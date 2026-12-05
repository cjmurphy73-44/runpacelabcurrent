// base44/functions/calculateTrainingLoad/entry.ts
import { createClientFromRequest } from "npm:@base44/sdk@0.8.38";

interface CalculateTrainingLoadArgs {
  dailyTSSHistory?: number[];
  previousCTL?: number;
  previousATL?: number;
  dailyTSS?: number;
  ctlTauDays?: number;
  atlTauDays?: number;
  ctl?: number;
  atl?: number;
}

export function computeTrainingLoadRequest(args: CalculateTrainingLoadArgs) {
  const { dailyTSSHistory, previousCTL, previousATL, dailyTSS, ctlTauDays = 42, atlTauDays = 7, ctl, atl } = args;

  // Explicit previous loads are required for a single-day update.
  // Earlier default parameters could silently choose CTL when the caller
  // asked only for ATL, and could erase a missing history baseline as zero.
  if (dailyTSS !== undefined && (previousCTL !== undefined || previousATL !== undefined)) {
    const nextCTL=previousCTL===undefined?null:previousCTL*Math.exp(-1/ctlTauDays)+
      dailyTSS*(1-Math.exp(-1/ctlTauDays));
    const nextATL=previousATL===undefined?null:previousATL*Math.exp(-1/atlTauDays)+
      dailyTSS*(1-Math.exp(-1/atlTauDays));
    if(nextCTL!==null&&nextATL!==null)
      return {ctl:nextCTL,atl:nextATL,tsb:nextCTL-nextATL};
    if(nextCTL!==null)return {ctl:nextCTL};
    if(nextATL!==null)return {atl:nextATL};
  }

  // calculateTSB
  if (ctl !== undefined && atl !== undefined) {
    return { tsb: ctl - atl };
  }

  // calculateEWMA
  if (dailyTSSHistory && previousCTL !== undefined && previousATL !== undefined) {
    let currentCTL = previousCTL;
    let currentATL = previousATL;
    const ctlLambda = 1 - Math.exp(-1 / ctlTauDays);
    const atlLambda = 1 - Math.exp(-1 / atlTauDays);
    for (const tss of dailyTSSHistory) {
      currentCTL = currentCTL + (tss - currentCTL) * ctlLambda;
      currentATL = currentATL + (tss - currentATL) * atlLambda;
    }
    const roundedCTL = Number(currentCTL.toFixed(1));
    const roundedATL = Number(currentATL.toFixed(1));
    return { ctl: roundedCTL, atl: roundedATL, tsb: Number((roundedCTL - roundedATL).toFixed(1)) };
  }

  return { error: "Invalid arguments provided for training load calculation." };
}
export async function handleTrainingLoadHttp(req:Request,client?:any):Promise<Response>{
  if(req.method!=="POST")return Response.json({error:"Method not allowed"},{status:405});
  const base44=client??createClientFromRequest(req);
  const user=await base44.auth.me().catch(()=>null);
  if(!user?.id)return Response.json({error:"Unauthorized"},{status:401});
  const body=await req.json().catch(()=>null);
  if(!body||typeof body!=="object"||Array.isArray(body))
    return Response.json({error:"Invalid input"},{status:400});
  const allowed=["dailyTSSHistory","previousCTL","previousATL","dailyTSS",
    "ctlTauDays","atlTauDays","ctl","atl"];
  const numericValid=(n:any)=>typeof n==="number"&&Number.isFinite(n)&&
    n>=0&&n<=1000000;
  if(Object.keys(body).some(key=>!allowed.includes(key))||
     Object.entries(body).some(([key,value])=>key!=="dailyTSSHistory"&&!numericValid(value))||
     (body.dailyTSSHistory!==undefined&&(!Array.isArray(body.dailyTSSHistory)||
       body.dailyTSSHistory.length>3660||
       body.dailyTSSHistory.some((n:any)=>!numericValid(n))))||
     (body.ctlTauDays!==undefined&&(body.ctlTauDays<=0||body.ctlTauDays>365))||
     (body.atlTauDays!==undefined&&(body.atlTauDays<=0||body.atlTauDays>365)))
    return Response.json({error:"Invalid input"},{status:400});
  const result=computeTrainingLoadRequest(body);
  return "error" in result ? Response.json(result,{status:400}) :
    Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
}
Deno.serve((req:Request)=>handleTrainingLoadHttp(req));

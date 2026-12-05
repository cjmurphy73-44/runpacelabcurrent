import { createClientFromRequest } from "npm:@base44/sdk@0.8.38";

interface BanisterLoadInput {
  date: string;
  tss: number;
}

interface FitnessSummary {
  date: string;
  ctl: number;
  atl: number;
  tsb: number;
}

interface CalculateBanisterModelArgs {
  durationMinutes?: number;
  avgHr?: number;
  restHr?: number;
  maxHr?: number;
  sex?: 'male' | 'female';
  previousCtl?: number;
  dailyTss?: number;
  timeConstant?: number;
  previousAtl?: number;
  ctl?: number;
  atl?: number;
  inputs?: BanisterLoadInput[];
  initialCtl?: number;
  initialAtl?: number;
}

/**
 * Calculates Training Impulse (TRIMP) using Banister's heart rate reserve formula.
 */
export function calcTrimp(durationMinutes: number, avgHr: number, restHr: number, maxHr: number, sex: 'male' | 'female' = 'male'): number {
  if (!durationMinutes || durationMinutes <= 0 || !avgHr || !maxHr || maxHr <= restHr) {
    return 0;
  }
  const hrr = Math.max(0, Math.min(1, (avgHr - restHr) / (maxHr - restHr)));
  const isFemale = sex === 'female';
  const a = isFemale ? 0.86 : 0.64;
  const b = isFemale ? 1.67 : 1.92;
  const trimp = durationMinutes * hrr * a * Math.exp(b * hrr);
  return Math.round(trimp * 100) / 100;
}

/**
 * Calculates Chronic Training Load (CTL - Fitness) using EWMA.
 */
export function calculateCTL(previousCtl: number, dailyTss: number, timeConstant: number = 42): number {
  const factor = 1 - Math.exp(-1 / timeConstant);
  return Math.round((previousCtl * Math.exp(-1 / timeConstant) + dailyTss * factor) * 100) / 100;
}

/**
 * Calculates Acute Training Load (ATL - Fatigue) using EWMA.
 */
export function calculateATL(previousAtl: number, dailyTss: number, timeConstant: number = 7): number {
  const factor = 1 - Math.exp(-1 / timeConstant);
  return Math.round((previousAtl * Math.exp(-1 / timeConstant) + dailyTss * factor) * 100) / 100;
}

/**
 * Calculates Training Stress Balance (TSB - Form).
 */
export function calculateTSB(ctl: number, atl: number): number {
  return Math.round((ctl - atl) * 100) / 100;
}

/**
 * Computes a full timeline series of CTL, ATL, and TSB from daily training load inputs.
 */
export function computeBanisterTimeline(inputs: BanisterLoadInput[], initialCtl: number = 0, initialAtl: number = 0): FitnessSummary[] {
  let currentCtl = initialCtl;
  let currentAtl = initialAtl;

  return inputs.map((day) => {
    currentCtl = calculateCTL(currentCtl, day.tss);
    currentAtl = calculateATL(currentAtl, day.tss);
    const tsb = calculateTSB(currentCtl, currentAtl);
    return {
      date: day.date,
      ctl: currentCtl,
      atl: currentAtl,
      tsb,
    };
  });
}

export function computeBanisterRequest(args: CalculateBanisterModelArgs) {
  const { 
    durationMinutes, avgHr, restHr, maxHr, sex,
    previousCtl, dailyTss, timeConstant, previousAtl,
    ctl, atl, inputs, initialCtl = 0, initialAtl = 0
  } = args;

  if (durationMinutes !== undefined && avgHr !== undefined && restHr !== undefined && maxHr !== undefined && sex !== undefined) {
    return { trimp: calcTrimp(durationMinutes, avgHr, restHr, maxHr, sex) };
  }

  if (previousCtl !== undefined && dailyTss !== undefined && timeConstant !== undefined) {
    return { ctl: calculateCTL(previousCtl, dailyTss, timeConstant) };
  }

  if (previousAtl !== undefined && dailyTss !== undefined && timeConstant !== undefined) {
    return { atl: calculateATL(previousAtl, dailyTss, timeConstant) };
  }

  if (ctl !== undefined && atl !== undefined) {
    return { tsb: calculateTSB(ctl, atl) };
  }

  if (inputs !== undefined) {
    return { timeline: computeBanisterTimeline(inputs, initialCtl, initialAtl) };
  }

  return { error: "Invalid arguments provided for Banister model calculation." };
}

// The deployed Base44 runtime calls authenticated HTTP handlers, not an
// injected (base44, context, args) export. This endpoint is read-only.
export async function handleBanisterHttp(req: Request, client?: any): Promise<Response> {
  if(req.method!=="POST") return Response.json({error:"Method not allowed"},{status:405});
  const base44=client??createClientFromRequest(req);
  const user=await base44.auth.me().catch(()=>null);
  if(!user?.id)return Response.json({error:"Unauthorized"},{status:401});
  const args=await req.json().catch(()=>null);
  if(!args||typeof args!=="object"||Array.isArray(args))
    return Response.json({error:"Invalid input"},{status:400});
  const allowed=["durationMinutes","avgHr","restHr","maxHr","sex","previousCtl",
    "dailyTss","timeConstant","previousAtl","ctl","atl","inputs","initialCtl","initialAtl"];
  if(Object.keys(args).some(key=>!allowed.includes(key)) ||
     Object.entries(args).some(([key,value])=>key!=="inputs" && key!=="sex" &&
       (typeof value!=="number"||!Number.isFinite(value)||Math.abs(value)>1e6)) ||
     (args.sex!==undefined&&!["male","female"].includes(args.sex)) ||
     (args.inputs!==undefined&&(!Array.isArray(args.inputs)||args.inputs.length>3660||
        args.inputs.some((row:any)=>!row||typeof row.date!=="string"||
          !/^\\d{4}-\\d{2}-\\d{2}$/.test(row.date)||
          typeof row.tss!=="number"||!Number.isFinite(row.tss)||
          row.tss<0||row.tss>10000))) ||
     (args.timeConstant!==undefined && (args.timeConstant<=0||args.timeConstant>365)) ||
     (args.durationMinutes!==undefined && (args.durationMinutes<0||args.durationMinutes>1440)))
    return Response.json({error:"Invalid input"},{status:400});
  const result=computeBanisterRequest(args);
  return "error" in result ? Response.json(result,{status:400}) :
    Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
}
Deno.serve((req:Request)=>handleBanisterHttp(req));

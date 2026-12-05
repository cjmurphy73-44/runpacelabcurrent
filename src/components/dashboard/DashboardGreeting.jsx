import React from "react";
import {Activity,Gauge,ChevronDown} from "lucide-react";

function greeting(){
 const hour=new Date().getHours();
 return hour<12?"Good morning":hour<18?"Good afternoon":"Good evening";
}
const valid=n=>typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=10000;

export default function DashboardGreeting({athlete}){
 const name=typeof athlete?.first_name==="string"?athlete.first_name.trim():"";
 const ctl=athlete?.current_ctl;
 const tsb=athlete?.current_tsb;
 const showModel=valid(ctl)||valid(tsb);
 return <header className="min-w-0 space-y-2 pb-0 sm:space-y-3">
  <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
    {new Date().toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"long"})}
  </p>
  <h1 className="max-w-full break-words font-heading text-[clamp(1.6rem,5vw,2.45rem)] font-bold leading-[1.14] tracking-[-0.045em]">
    {greeting()}{name?`, ${name}`:""}
  </h1>
  {showModel&&<details className="group max-w-full pt-1">
    <summary className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2">
      <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true"/>
      Training load context
      <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true"/>
    </summary>
    <div className="mt-2 flex flex-wrap items-center gap-2" aria-label="Modelled training load, not a direct fitness or recovery measurement">
      {valid(ctl)&&<div className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs">
       <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true"/>
       <span className="text-muted-foreground">Chronic load</span>
       <strong className="font-mono tabular-nums">{Math.round(ctl)}</strong>
      </div>}
      {valid(tsb)&&<div className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs">
       <Gauge className="h-3.5 w-3.5 text-primary" aria-hidden="true"/>
       <span className="text-muted-foreground">Training balance</span>
       <strong className="font-mono tabular-nums">{tsb>=0?"+":""}{Math.round(tsb)}</strong>
      </div>}
      <p className="w-full text-xs leading-relaxed text-muted-foreground">Modelled load, not measured fitness or readiness.</p>
    </div>
  </details>}
 </header>;
}

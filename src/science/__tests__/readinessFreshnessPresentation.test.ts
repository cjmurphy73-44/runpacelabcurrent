import { describe,expect,it } from "vitest";
import { selectRecoveryEvidence } from "../../../base44/shared/readinessFreshness";
import { presentReadiness } from "../../lib/readinessPresentation";

describe("dated recovery source evidence",()=>{
 const today="2026-11-29";
 it("picks the most recent eligible date regardless of input order",()=>{
   const rows=[{date:"2026-11-26",hrv:55},{date:"2026-11-29",hrv:59},
     {date:"2026-11-28",hrv:57}];
   const x=selectRecoveryEvidence(rows,today);
   expect(x.state).toBe("recent");
   expect(x.latest.hrv).toBe(59);
   expect(x.age_days).toBe(0);
 });
 it("permits previous calendar day for device timezone sync",()=>{
   const x=selectRecoveryEvidence([{date:"2026-11-28",hrv:51}],today);
   expect(x.state).toBe("recent");
   expect(x.age_days).toBe(1);
 });
 it("withholds previous-week metrics instead of claiming readiness today",()=>{
   const x=selectRecoveryEvidence([{date:"2026-11-22",hrv:51}],today);
   expect(x.state).toBe("stale");
   expect(x.latest).toBeNull();
   expect(x.observed_on).toBe("2026-11-22");
 });
 it("does not let future or invalid date records become current",()=>{
   const x=selectRecoveryEvidence([{date:"2026-11-30",hrv:51},
     {date:"2026-02-31",hrv:50},{date:"abc",hrv:45}],today);
   expect(x.state).toBe("missing");
   expect(x.latest).toBeNull();
 });
 it("fails closed on empty or non-array source",()=>{
   expect(selectRecoveryEvidence(null,today).state).toBe("unavailable");
   expect(selectRecoveryEvidence([],today).state).toBe("missing");
 });
});
describe("readiness display evidence boundary",()=>{
 const base={score:42,signal_count:3,has_baseline:true,observed_on:"2026-11-29",
   freshness:"recent",data_age_days:0};
 it("calls a low score a modelled estimate, never medical fatigue",()=>{
   const x=presentReadiness(base);
   expect(x).toMatchObject({state:"current",score:42,label:"Lower modelled readiness"});
   expect(JSON.stringify(x).toLowerCase()).not.toMatch(/high fatigue|injury clearance|diagnosed/);
 });
 it("withholds stale, old-schema, and out-of-range model responses",()=>{
   expect(presentReadiness({...base,freshness:"stale"}).score).toBeNull();
   expect(presentReadiness({...base,freshness:undefined}).state).toBe("unavailable");
   expect(presentReadiness({...base,data_age_days:4}).state).toBe("unavailable");
   expect(presentReadiness({...base,score:125}).state).toBe("insufficient");
 });
 it("makes absent personal baseline explicit",()=>{
   expect(presentReadiness({...base,has_baseline:false}).label).toBe("Limited baseline");
 });
});

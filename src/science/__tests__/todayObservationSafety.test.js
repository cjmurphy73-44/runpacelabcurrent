import {describe,it,expect} from "vitest";
import {describeTodayObservations} from "../../components/dashboard/TodayFocusLine";
const today="2026-11-30";
describe("today observations never prescribe from a readiness score or TSB",()=>{
 it("shows only current-day scores and modelled balance without training prescriptions",()=>{
   const x=describeTodayObservations({today,tsb:-27,metrics:[
      {date:today,readiness_score:38},{date:"2026-11-25",readiness_score:96},
   ]});
   expect(x.summary).toContain("38/100");
   expect(x.summary).toContain("Modelled training balance: -27");
   expect((x.summary+x.limitation)).not.toMatch(/keep today easy|rest today|train to plan|prioritise recovery|ready for intensity/i);
   expect(x.limitation).toMatch(/not a medical recovery assessment/i);
 });
 it("never promotes stale or malformed recovery into current readiness",()=>{
   expect(describeTodayObservations({today,metrics:[{date:"2026-11-20",readiness_score:99}]})).toBeNull();
   expect(describeTodayObservations({today,metrics:[{date:today,readiness_score:120}]})).toBeNull();
   expect(describeTodayObservations({today,metrics:[{date:today,readiness_score:-10}]})).toBeNull();
   expect(describeTodayObservations({today,tsb:NaN,metrics:[]})).toBeNull();
 });
 it("withholds ambiguous duplicate readings instead of selecting an arbitrary one",()=>{
   expect(describeTodayObservations({today,metrics:[
    {date:today,readiness_score:80},{date:today,readiness_score:20},
   ]})).toBeNull();
 });
});

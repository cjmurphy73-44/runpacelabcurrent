import { describe, expect, it } from "vitest";
import { observeTodayHrv } from "../../lib/todayRecoveryEvidence";

const day = "2026-11-29";
const row = (date, value, source="garmin") => ({
  date,hrv_ms:value,recovery_source:source,
});
const baseline=[
  row("2026-11-25",60),row("2026-11-23",61),
  row("2026-11-21",62),row("2026-11-18",59),
];
describe("Today's recovery evidence contracts",()=>{
  it("only describes a current observation with four dated same-source baseline days",()=>{
    const result=observeTodayHrv([row(day,48),...baseline],day);
    expect(result).toMatchObject({
      state:"descriptive_only",hrvMs:48,observedOn:day,
      baselineDays:4,source:"garmin",
    });
    expect(result.message).toMatch(/cannot establish fatigue/);
    expect(JSON.stringify(result)).not.toMatch(/train easy|overreaching|medical clearance/i);
  });
  it("refuses historical records as if they are today's current recovery",()=>{
    const r=observeTodayHrv([row("2026-11-25",32),...baseline],day);
    expect(r.state).toBe("unavailable");
  });
  it("never uses another device to pad missing recovery baseline",()=>{
    const r=observeTodayHrv([row(day,35),...baseline.slice(0,2),
      row("2026-11-20",80,"oura"),row("2026-11-19",72,"oura")],day);
    expect(r.reason).toBe("insufficient_same_source_baseline");
  });
  it("fails closed when a date has conflicting duplicate readings",()=>{
    const r=observeTodayHrv([row(day,40),row(day,75),...baseline],day);
    expect(r.reason).toBe("duplicate_calendar_day");
  });
  it("rejects future readings, malformed dates, invalid HRV and unknown source",()=>{
    const invalid=[
      row("2026-11-30",40),row("nonsense",50),
      row(day,NaN),row(day,-1),row(day,350),
      {date:day,hrv_ms:42},
    ];
    expect(observeTodayHrv([...invalid,...baseline],day).state).toBe("unavailable");
  });
  it("does not mislabel missing readings as successful recovery",()=>{
    expect(observeTodayHrv([],day).state).toBe("unavailable");
    expect(observeTodayHrv([row(day,40)],day).state).toBe("unavailable");
  });
});

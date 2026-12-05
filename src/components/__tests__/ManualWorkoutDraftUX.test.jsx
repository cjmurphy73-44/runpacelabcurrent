import React from "react";
import {afterEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
const m=vi.hoisted(()=>({save:vi.fn(),toast:vi.fn()}));
vi.mock("@/services/manualWorkout",()=>({saveManualWorkout:m.save}));
vi.mock("@/api/base44Client",()=>({base44:{}}));
vi.mock("@/components/ui/use-toast",()=>({useToast:()=>({toast:m.toast})}));
import WorkoutLogWizard from "../workout/WorkoutLogWizard";
function Host(){const [open,setOpen]=React.useState(true);return <><button onClick={()=>setOpen(true)}>Reopen</button><WorkoutLogWizard open={open} athleteId="owner" onClose={()=>setOpen(false)}/></>}
afterEach(()=>{cleanup();vi.clearAllMocks();});
describe("manual workout draft",()=>{
 it("retains entered metrics on close, and discards explicitly",async()=>{
  render(<Host/>);
  fireEvent.click(screen.getByRole("button",{name:"Continue"}));
  fireEvent.change(screen.getByLabelText("Duration (min)"),{target:{value:"47"}});
  fireEvent.keyDown(screen.getByRole("dialog"),{key:"Escape"});
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button",{name:"Reopen"}));
  expect(screen.getByLabelText("Duration (min)").value).toBe("47");
  fireEvent.click(screen.getByRole("button",{name:"Discard draft"}));
  fireEvent.click(screen.getByRole("button",{name:"Continue"}));
  expect(screen.getByLabelText("Duration (min)").value).toBe("30");
 });
 it("does not invent a TSS estimate before a confirmed save",async()=>{
  m.save.mockResolvedValueOnce({workout_session:{id:"one",athlete_id:"owner",duration_minutes:30,session_tss:90},training_load_refreshed:true});
  render(<Host/>);
  fireEvent.click(screen.getByRole("button",{name:"Continue"}));
  fireEvent.click(screen.getByRole("button",{name:"Continue"}));
  expect(screen.getByText("Calculated after save")).toBeTruthy();
  expect(screen.queryByText("Est. TSS")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Confirm & save"}));
  expect(await screen.findByText("Workout logged")).toBeTruthy();
  expect(screen.getByText("90 TSS")).toBeTruthy();
 });
 it("rejects a negative distance before confirmation",()=>{
  render(<Host/>);
  fireEvent.click(screen.getByRole("button",{name:"Continue"}));
  fireEvent.change(screen.getByLabelText("Distance (km)"),{target:{value:"-1"}});
  expect(screen.getByRole("button",{name:"Continue"}).disabled).toBe(true);
 });
});

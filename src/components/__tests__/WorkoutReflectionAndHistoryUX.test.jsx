import React from "react";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {MemoryRouter} from "react-router-dom";
const api=vi.hoisted(()=>({invoke:vi.fn(),filter:vi.fn()}));
vi.mock("@/api/base44Client",()=>({base44:{
 functions:{invoke:api.invoke},entities:{WorkoutSession:{filter:api.filter}},
}}));
import WorkoutAthleteReflection from "../workout/WorkoutAthleteReflection";
import WorkoutComparableHistory from "../workout/WorkoutComparableHistory";
const workout={id:"workout-one",athlete_id:"athlete-one",sport:"running",date:"2026-11-30"};
function mount(children){
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 return render(<QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>);
}
afterEach(cleanup);
beforeEach(()=>{api.invoke.mockReset();api.filter.mockReset();});
describe('workout athlete reflection UX remains private and explicit',()=>{
 it('loads existing entry and edits only after pressing save',async()=>{
  api.invoke.mockResolvedValueOnce({data:{state:"saved",reflection:{perceived_effort:6,note:"felt tired"}}});
  api.invoke.mockResolvedValueOnce({data:{state:"saved",reflection:{perceived_effort:7,note:"felt strong"}}});
  mount(<WorkoutAthleteReflection workout={workout} accountId="owner"/>);
  expect(await screen.findByText("Perceived effort: 6/10")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Edit reflection"}));
  fireEvent.change(screen.getByLabelText(/Perceived effort/),{target:{value:"7"}});
  fireEvent.change(screen.getByLabelText(/Private note/),{target:{value:"felt strong"}});
  fireEvent.click(screen.getByRole("button",{name:"Save reflection"}));
  expect(await screen.findByText("Your private reflection was saved.")).toBeTruthy();
  await waitFor(()=>expect(api.invoke).toHaveBeenCalledWith("athleteSessionReflection",{
    action:"save",workout_id:"workout-one",athlete_id:"athlete-one",perceived_effort:7,note:"felt strong",
  }));
  expect(screen.getByText("Perceived effort: 7/10")).toBeTruthy();
 });
 it('requests a one-time, consented review and clearly links to the separate plan review',async()=>{
  api.invoke.mockResolvedValueOnce({data:{state:"saved",reflection:{perceived_effort:9,note:"private diary"}}});
  api.invoke.mockResolvedValueOnce({data:{
   state:"review",observation:"You reported high perceived effort.",
   recorded:["50 recorded minutes"],plan_review:{plan_unchanged:true,reflection_not_shared_with_plan_ai:true},
  }});
  mount(<WorkoutAthleteReflection workout={workout} accountId="owner"/>);
  expect(await screen.findByRole("button",{name:"Review my effort and next steps"})).toBeTruthy();
  expect(api.invoke).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Your session review")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Review my effort and next steps"}));
  expect(await screen.findByText("Your session review")).toBeTruthy();
  expect(screen.getByText("You reported high perceived effort.")).toBeTruthy();
  expect(screen.getByRole("link",{name:"Open plan review"}).getAttribute("href")).toBe("/plan?reflectionWorkout=workout-one");
  expect(api.invoke).toHaveBeenCalledWith("athleteSessionReflection",{
   action:"review",workout_id:"workout-one",athlete_id:"athlete-one",
   consent_to_review:true,
  });
  expect(screen.getByText(/Your saved reflection and training plan remain unchanged/)).toBeTruthy();
 });
 it('never presents an owner-only edit control in coach view',()=>{
  mount(<WorkoutAthleteReflection workout={workout} accountId="coach" readOnly/>);
  expect(screen.queryByRole("button",{name:"Add reflection"})).toBeNull();
  expect(api.invoke).not.toHaveBeenCalled();
 });
 it('fails visibly without silently overwriting a prior reflection',async()=>{
  api.invoke.mockResolvedValueOnce({data:{state:"empty",reflection:null}})
    .mockRejectedValueOnce(new Error("private backend details"));
  mount(<WorkoutAthleteReflection workout={workout} accountId="owner"/>);
  fireEvent.click(await screen.findByRole("button",{name:"Add reflection"}));
  fireEvent.click(screen.getByRole("button",{name:"Save reflection"}));
  expect(await screen.findByText(/Could not save your reflection/)).toBeTruthy();
  expect(screen.queryByText("private backend details")).toBeNull();
 });
});
describe("workout comparable panel",()=>{
 it('shows a safe insufficiency statement when there is no verified comparative history',async()=>{
  api.filter.mockResolvedValueOnce([]);
  mount(<WorkoutComparableHistory workout={workout} accountId="owner"/>);
  expect(await screen.findByText(/There aren't enough independent/)).toBeTruthy();
  expect(screen.queryByText(/fitness improved/)).toBeNull();
 });
 it('hides private historical reads in coach view',()=>{
  mount(<WorkoutComparableHistory workout={workout} accountId="coach" readOnly/>);
  expect(screen.queryByText("Similar-effort history")).toBeNull();
  expect(api.filter).not.toHaveBeenCalled();
 });
});

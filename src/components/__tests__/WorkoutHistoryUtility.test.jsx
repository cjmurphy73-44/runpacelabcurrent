import React from "react";
import {afterEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
const state=vi.hoisted(()=>({rows:[],error:false,pending:false}));
vi.mock("@tanstack/react-query",()=>({
 useQueryClient:()=>({}),
 useInfiniteQuery:()=>({data:{pages:[state.rows]},isError:state.error,
  isPending:state.pending,hasNextPage:false,refetch:vi.fn(),fetchNextPage:vi.fn()}),
}));
vi.mock("@/hooks/useAthlete",()=>({useAthlete:()=>({
 accountId:"owner",athlete:{id:"athlete"},loading:false,error:null,
 refetch:vi.fn(),
})}));
vi.mock("@/components/workout/WorkoutLogWizard",()=>({default:()=>null}));
import Workouts from "../../pages/Workouts";
afterEach(()=>{cleanup();state.rows=[];state.error=false;state.pending=false;});
const show=()=>render(<MemoryRouter><Workouts/></MemoryRouter>);
describe("Workout History minor usability and navigation",()=>{
 it("displays sport-correct pace/speed from saved measurements without invented zones",()=>{
  state.rows=[
   {id:"run",athlete_id:"athlete",date:"2026-11-29",sport:"running",distance_km:10,duration_minutes:50},
   {id:"bike",athlete_id:"athlete",date:"2026-11-28",sport:"cycling",distance_km:30,duration_minutes:60},
   {id:"swim",athlete_id:"athlete",date:"2026-11-27",sport:"swimming",distance_km:0.8,duration_minutes:20},
  ];
  show();
  expect(screen.getByText("5:00 /km")).toBeTruthy();
  expect(screen.getByText("30.0 km/h")).toBeTruthy();
  expect(screen.getByText("2:30 /100m")).toBeTruthy();
  expect(screen.queryByText(/fitness improved/i)).toBeNull();
 });
 it("filters loaded sessions by search and clears the filter",()=>{
  state.rows=[
   {id:"run",athlete_id:"athlete",date:"2026-11-29",sport:"running",duration_minutes:25},
   {id:"bike",athlete_id:"athlete",date:"2026-11-28",sport:"cycling",duration_minutes:30},
  ];
  show();
  fireEvent.change(screen.getByLabelText("Search loaded workouts by sport or date"),{target:{value:"Bike"}});
  expect(screen.queryByRole("link",{name:/Run/})).toBeNull();
  expect(screen.getByRole("link",{name:/Bike/})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Clear filters"}));
  expect(screen.getByRole("link",{name:/Run/})).toBeTruthy();
 });
 it("rejects inverted date ranges",()=>{
  show();
  fireEvent.change(screen.getByLabelText("From"),{target:{value:"2026-11-30"}});
  fireEvent.change(screen.getByLabelText("To"),{target:{value:"2026-11-01"}});
  expect(screen.getByRole("alert").textContent).toMatch(/valid date range/);
 });
 it("preserves safe navigation of workout IDs containing punctuation",()=>{
  state.rows=[{id:"bad?query=1",athlete_id:"athlete",date:"2026-11-29",
   sport:"cycling",distance_km:12,duration_minutes:40}];
  show();
  expect(screen.getByRole("link",{name:/Bike/}).getAttribute("href"))
   .toBe("/workouts/bad%3Fquery%3D1");
 });
 it("keeps manual logging and file import discoverable for empty history",()=>{
  show();
  expect(screen.getByText("No workouts yet")).toBeTruthy();
  expect(screen.getByRole("button",{name:/Log a workout/})).toBeTruthy();
  expect(screen.getByRole("link",{name:/Import a file/}).getAttribute("href")).toBe("/import");
 });
});

import React from "react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {cleanup,render,screen} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import Landing from "../../pages/Landing";
import ProductPreview from "../landing/ProductPreview";
const auth=vi.hoisted(()=>({authenticated:false,ready:true}));
vi.mock("@/lib/AuthContext",()=>({useAuth:()=>({
 user:auth.authenticated?{id:"existing-owner"}:null,
 isAuthenticated:auth.authenticated,authChecked:auth.ready,isLoadingAuth:false,
})}));
vi.mock("@/components/layout/ThemeToggle",()=>({default:()=>(
 <button aria-label="Switch appearance">Appearance</button>
)}));
afterEach(()=>{cleanup();auth.authenticated=false;auth.ready=true;});
const show=()=>render(<MemoryRouter><Landing/></MemoryRouter>);
describe("public site communicates the genuine TrainPaceLab promise",()=>{
 it("makes the approved training tagline and public athlete journey the primary hierarchy",()=>{
   show();
   expect(screen.getByRole("heading",{level:1,name:/Understand your training.*Own your progress/i})).toBeTruthy();
   expect(screen.getByRole("heading",{name:/From another workout to a clearer picture/i})).toBeTruthy();
   expect(screen.getByRole("heading",{name:/Different sports.*right context/i})).toBeTruthy();
   expect(screen.getByRole("heading",{name:/maths should help you understand/i})).toBeTruthy();
 });
 it("keeps registration, sign-in, section navigation and file-import route honest",()=>{
   show();
   expect(screen.getByRole("link",{name:/Start your training history/}).getAttribute("href")).toBe("/register");
   expect(screen.getByRole("link",{name:"Sign in"}).getAttribute("href")).toBe("/login");
   expect(screen.getByRole("link",{name:/Bring in your first workout/}).getAttribute("href"))
     .toBe("/register?returnTo=%2Fimport");
   expect(screen.getByRole("link",{name:"How it works"}).getAttribute("href")).toBe("#how-it-works");
 });
 it("does not present unsupported live outcomes or a paid feature as free",()=>{
   show();
   expect(screen.queryByText(/guaranteed improvement|guaranteed readiness|100% accuracy/i)).toBeNull();
   expect(screen.queryByText(/all wearables connect automatically|every device supported/i)).toBeNull();
   expect(screen.getByText(/Missing streams stay missing/)).toBeTruthy();
 });
 it("shows meaningful session-loading copy before auth is known",()=>{
   auth.ready=false;
   show();
   expect(screen.getByRole("status").textContent).toMatch(/Checking your session/);
   expect(screen.queryByRole("heading",{level:1})).toBeNull();
 });
});
describe("example product visual states provenance and accessible chart equivalents",()=>{
 it("has an illustrative, explicitly non-live eight-week display",()=>{
   render(<ProductPreview/>);
   expect(screen.getByText("Illustrative data")).toBeTruthy();
   expect(screen.getByText(/not a screenshot of live athlete data/)).toBeTruthy();
   expect(screen.getByRole("table",{name:/Illustrative weekly planned and recorded training minutes/})).toBeTruthy();
   expect(screen.getByRole("row",{name:/W8 226 235/})).toBeTruthy();
 });
 it("calls volume observations by their name rather than calling them measured fitness",()=>{
   render(<ProductPreview/>);
   expect(screen.getByText(/not a measured improvement in fitness or readiness/)).toBeTruthy();
   expect(screen.queryByText("Fitness")).toBeNull();
   expect(screen.queryByText("Fatigue")).toBeNull();
 });
});

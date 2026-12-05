import React from "react";
import {describe,it,expect,afterEach} from "vitest";
import {render,screen,cleanup,fireEvent} from "@testing-library/react";
import {UIPreferencesProvider} from "../../../context/UIPreferencesContext";
import ThemeToggle from "../ThemeToggle";
afterEach(()=>{cleanup();window.localStorage.clear();});
describe("one-tap header appearance control",()=>{
 it("switches from dark to light, then back, using accessible labels",()=>{
  window.localStorage.setItem("appTheme","dark");
  render(<UIPreferencesProvider><ThemeToggle className="min-h-11 min-w-11"/></UIPreferencesProvider>);
  const lighten=screen.getByRole("button",{name:"Switch to light mode"});
  fireEvent.click(lighten);
  expect(screen.getByRole("button",{name:"Switch to dark mode"})).toBeTruthy();
  expect(document.documentElement.classList.contains("light")).toBe(true);
  expect(window.localStorage.getItem("appTheme")).toBe("light");
  fireEvent.click(screen.getByRole("button",{name:"Switch to dark mode"}));
  expect(document.documentElement.classList.contains("dark")).toBe(true);
 });
});

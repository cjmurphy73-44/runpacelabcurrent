import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { useAthlete } from "../useAthlete";

const fixture = vi.hoisted(() => ({ user: null, get: vi.fn(), filter: vi.fn() }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ user: fixture.user }) }));
vi.mock("@/api/base44Client", () => ({
  base44: { entities: { AthleteProfile: { get: fixture.get, filter: fixture.filter } } },
}));

describe("useAthlete account isolation", () => {
  it("clears prior account data immediately and ignores late reads after switching", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    let finishFirst;
    fixture.filter.mockImplementation(({ created_by_id: id }) => id === "first"
      ? new Promise(resolve => { finishFirst = resolve; })
      : Promise.resolve([{ id: "second-profile", created_by_id: "second" }]));
    fixture.user = { id: "first" };
    const { result, rerender, unmount } = renderHook(() => useAthlete(), { wrapper });

    fixture.user = { id: "second" };
    rerender();
    expect(result.current.athlete).toBeNull();
    await waitFor(() => expect(result.current.athlete?.id).toBe("second-profile"));

    await act(async () => finishFirst([{ id: "first-profile", created_by_id: "first" }]));
    expect(result.current.athlete?.id).toBe("second-profile");
    fixture.user = null;
    rerender();
    expect(result.current.athlete).toBeNull();
    unmount();
    client.clear();
  });
});

import { test, expect } from "@playwright/test";

async function denyExternalNetwork(page) {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1" && url.port === "4178") return route.continue();
    return route.abort("blockedbyclient");
  });
}

async function expectNoHorizontalOverflow(page, width) {
  const metrics = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(metrics.viewport).toBe(width);
  expect(metrics.document, JSON.stringify(metrics)).toBeLessThanOrEqual(width);
  expect(metrics.body, JSON.stringify(metrics)).toBeLessThanOrEqual(width);
}

test("390px iPhone Home layout and tab interactions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await denyExternalNetwork(page);
  await page.goto("/acceptance/index.html");
  await expect(page.getByRole("heading", { name: "Today at a glance" })).toBeVisible();
  await expect(page.getByText("Running capability", { exact: true })).toBeVisible();
  await expect(page.getByText("Runs · 42 days")).toBeVisible();
  await expect(page.getByText("Rides · 42 days")).toBeVisible();
  await expect(page.getByText("3:58/km", { exact: true })).toBeVisible();

  for (const label of ["Today", "Readiness", "Last workout"]) {
    const tab = page.getByRole("tab", { name: label });
    await expect(tab).toBeVisible();
    expect((await tab.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }

  await page.getByRole("tab", { name: "Readiness" }).click();
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await page.getByRole("tab", { name: "Last workout" }).click();
  await expect(page.getByText("Last saved workout", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Review last workout" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("tab", { name: "Today" }).click();
  await expect(page.getByText("Today's session unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText("We couldn't load your planned session. This is not confirmation of a rest day; check your plan again shortly.", { exact: true })).toBeVisible();

  await expectNoHorizontalOverflow(page, 390);
  await page.screenshot({ path: test.info().outputPath("home-390px.png"), fullPage: true });
});

test("desktop Home layout and keyboard tab navigation", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await denyExternalNetwork(page);
  await page.goto("/acceptance/index.html");
  await expect(page.getByRole("heading", { name: "Today at a glance" })).toBeVisible();
  await expect(page.getByText("Running capability", { exact: true })).toBeVisible();
  await expect(page.getByText("Runs · 42 days")).toBeVisible();
  await expect(page.getByText("Rides · 42 days")).toBeVisible();
  await expect(page.getByText("3:58/km", { exact: true })).toBeVisible();

  const tabs = page.getByRole("tab");
  await tabs.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Readiness" })).toHaveAttribute("data-state", "active");
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();

  await expectNoHorizontalOverflow(page, 1280);
  await page.screenshot({ path: test.info().outputPath("home-desktop-1280px.png"), fullPage: true });
});

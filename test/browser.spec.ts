import { inspectSpark, sparkGeometry } from "../lib/spark-geometry";
import { test, expect } from "@playwright/test";

for (const width of [1440, 1029, 390]) {
  test("asset values align with the exposure switch at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 898 });
    await page.goto("/");
    const panel = page.locator(".mix");
    const list = panel.locator(".mix-list");
    await expect(panel.locator(".mix-scroll")).toHaveAttribute("data-more", "true");
    for (const side of ["Collateral", "Debt"]) {
      const mode = panel.getByRole("button", { name: side, exact: true });
      await mode.click();
      await expect(mode).toHaveAttribute("aria-pressed", "true");
      const geometry = await panel.evaluate((node) => {
        const list = node.querySelector<HTMLElement>(".mix-list")!;
        const amount = list.querySelector("button > span:last-child")!.getBoundingClientRect();
        const edge = node.querySelector(".segmented")!.getBoundingClientRect().right;
        return {
          gap: Math.abs(amount.right - edge),
          offset: Math.abs(
            list.getBoundingClientRect().right -
              (list.offsetWidth - list.clientWidth || 8) / 2 -
              (edge + node.getBoundingClientRect().right - 1) / 2,
          ),
          horizontal: list.scrollWidth - list.clientWidth,
        };
      });
      expect(geometry.gap).toBeLessThan(1.1);
      expect(geometry.offset).toBeLessThan(0.6);
      expect(geometry.horizontal).toBeLessThanOrEqual(1);
      if (side === "Collateral") {
        await list.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
        await expect(panel.locator(".mix-scroll")).toHaveAttribute("data-more", "false");
      }
    }
    expect(await list.evaluate((node) => node.scrollTop)).toBe(0);
  });
}

test("keyboard search opens, navigates and dismisses", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Global search" }).click();
  const box = page.getByRole("combobox", { name: "Search dashboard" });
  await expect(box).toBeFocused();
  await box.fill("Analytics");
  await box.press("Escape");
  await expect(box).toBeHidden();
  await page.keyboard.press("Control+f");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");
  await box.fill("Notifications");
  await box.press("Enter");
  await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Latest events" }).getByRole("columnheader")).toHaveCount(6);
});

test("clearing an exposure filter preserves the size and lending group", async ({ page }) => {
  await page.goto("/?filter=borrowers&min=100000");
  const asset = page.locator(".mix-list button").first();
  await expect(page.locator(".positions-table tbody .safe-link").first()).toBeVisible();
  await asset.click();
  await expect(asset).toHaveAttribute("aria-pressed", "true");
  await asset.click();
  await expect(asset).toHaveAttribute("aria-pressed", "false");
  await expect(page).toHaveURL(/filter=borrowers&min=100000/);
  await expect(page.locator(".positions-panel")).toHaveAttribute("aria-busy", "false");
  const table = page.getByRole("table", { name: "Positions", exact: true });
  const sort = table.getByRole("button", { name: "Collateral", exact: true });
  await sort.click();
  await expect(table.getByRole("columnheader", { name: "Collateral", exact: true })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await expect(page.locator(".positions-panel")).toHaveAttribute("aria-busy", "false");
  await expect(sort).toBeFocused();
});

test("a filtered export downloads one CSV", async ({ page }) => {
  await page.goto("/?min=1000000");
  await expect(page.locator(".positions-table tbody .safe-link").first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.locator(".positions-panel .export-safes").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^safes-positions-.*\.csv$/);
  expect(await file.failure()).toBeNull();
});

test("sorting Accounts keeps the chosen action and period", async ({ page }) => {
  await page.goto("/activity?view=accounts&range=24h&kind=borrow");
  const table = page.getByRole("table", { name: "Accounts" });
  const borrowed = table.getByRole("columnheader", { name: "Borrowed" });
  await expect(borrowed).toHaveAttribute("aria-sort", "descending");
  await borrowed.getByRole("button").click();
  await expect(borrowed).toHaveAttribute("aria-sort", "ascending");
  const query = new URL(page.url()).searchParams;
  expect(query.get("kind")).toBe("borrow");
  expect(query.get("range")).toBe("24h");
  expect(query.get("sort")).toBe("borrow");
  expect(query.get("dir")).toBe("asc");
});

test("paging and sorting transactions use the same snapshot day", async ({ page }) => {
  await page.goto("/activity?view=transactions&range=All");
  const table = page.getByRole("table", { name: "Lending events" });
  await expect(table.getByText("Action · 24h")).toBeVisible();
  const receipts = () =>
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/activity/receipts");
  const next = receipts();
  await page.getByRole("button", { name: "Next events", exact: true }).click();
  const second = await next;
  expect(second.ok()).toBe(true);
  const window = new URL(second.url()).searchParams;
  expect(window.get("page")).toBe("1");
  expect(Number(window.get("to")) - Number(window.get("from"))).toBe(86400);
  await expect(table.locator("tbody tr:not([aria-hidden])").first()).toBeVisible();
  const sorted = receipts();
  await table.getByRole("button", { name: "Token amount", exact: true }).click();
  const response = await sorted;
  expect(response.ok()).toBe(true);
  const query = new URL(response.url()).searchParams;
  expect(query.get("sort")).toBe("desc");
  for (const param of ["from", "to", "block"]) expect(query.get(param)).toBe(window.get(param));
  await expect(table.getByRole("columnheader", { name: "Token amount" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
});

test("daily balances expand and collapse from the keyboard", async ({ page }) => {
  await page.goto("/activity?view=balances&range=30D");
  const table = page.getByRole("table", { name: "Balance trends" });
  const details = table.getByRole("button", { name: /^Daily balances for / }).first();
  await details.focus();
  await details.press("Enter");
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await expect(table.getByRole("slider", { name: "Daily balances" })).toBeVisible();
  await details.press("Space");
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await expect(table.getByRole("slider", { name: "Daily balances" })).toHaveCount(0);
});

test("the inspection cursor follows the actual SVG across uneven intervals", async ({ page }) => {
  const { points, paths } = sparkGeometry([50, 100, 50], [1000, 1010, 1040])!;
  const samples = await page.evaluate((path) => {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
    line.setAttribute("d", path);
    const length = line.getTotalLength();
    return Array.from({ length: 39 }, (_, i) => {
      const { x, y } = line.getPointAtLength((length * (i + 1)) / 40);
      return { x, y };
    });
  }, paths[0].join(" "));
  for (const { x, y } of samples) expect(Math.abs(inspectSpark(points, x).y! - y)).toBeLessThan(0.1);
});

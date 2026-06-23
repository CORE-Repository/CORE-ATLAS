import { mkdir } from "node:fs/promises";
import path from "node:path";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error(
    "Playwright is not installed. Install it with `npm install -D playwright` before running ui:smoke.",
  );
  process.exit(1);
}

const baseUrl = process.env.DASHBOARD_URL ?? "http://localhost:3000";
const outDir = path.resolve("test-results/dashboard-smoke");
const views = [
  ["overview", "ESCO microcredential workbench"],
  ["individual", "Individual pathways"],
  ["transition", "Career transition"],
  ["institution", "Institution gaps"],
  ["inrole", "In-role gaps"],
  ["catalog", "Data catalog"],
  ["graph", "Graph explorer"],
];
const viewports = [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
];

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  for (const [viewportName, viewport] of viewports) {
    const page = await browser.newPage({ viewport });
    for (const [view, expectedText] of views) {
      await page.goto(`${baseUrl}/?view=${view}`, { waitUntil: "load" });
      await page.getByText(expectedText, { exact: false }).first().waitFor();
      await page.screenshot({
        path: path.join(outDir, `${viewportName}-${view}.png`),
        fullPage: false,
      });
    }
    await page.goto(`${baseUrl}/?view=catalog`, { waitUntil: "load" });
    await page.getByPlaceholder("Search datasets").fill("supply");
    await page.getByText("snapshot_supply_vs_demand.csv").first().click();
    await page.getByPlaceholder("Filter visible rows").fill("python");
    await page.getByText("python", { exact: false }).first().waitFor();
    await page.screenshot({
      path: path.join(outDir, `${viewportName}-catalog-filter.png`),
      fullPage: false,
    });
    await page.close();
  }
} finally {
  await browser.close();
}

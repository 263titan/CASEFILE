import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const routes = ["/", "/breach-check/", "/intelligence/", "/methodology/", "/crime-watch/", "/workspace/"];

for (const route of routes) {
  test(`axe WCAG 2.2 AA scan: ${route}`, async ({ page }) => {
    await page.goto(route);
    // Scan the final visual state, not an in-flight reveal transition.
    await page.addStyleTag({ content: ".reveal-on-scroll { opacity: 1 !important; transform: none !important; transition: none !important; }" });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    const violations = results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
    }));
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });
}

test("keyboard users can reach skip navigation and see focus", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  const focus = await skip.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
  });
  expect(focus.outlineStyle).not.toBe("none");
  expect(Number.parseFloat(focus.outlineWidth)).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
});

test("open search dialog passes axe accessibility checks", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Search records/i }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
  }));
  expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
});

test("archive controls have accessible names and announce result changes", async ({ page }) => {
  await page.goto("/");
  const controls = page.locator("input, select, textarea, button");
  const unnamed = await controls.evaluateAll((elements) => elements
    .filter((element) => {
      const labelled = element.labels?.length > 0 || element.hasAttribute("aria-label")
        || element.hasAttribute("aria-labelledby") || Boolean(element.getAttribute("title"));
      const textButton = element.tagName === "BUTTON" && element.textContent.trim().length > 0;
      return !labelled && !textButton;
    })
    .map((element) => ({ tag: element.tagName, id: element.id, type: element.getAttribute("type") })));
  expect(unnamed).toEqual([]);
  const liveCount = page.locator("#result-count");
  await expect(liveCount).toHaveAttribute("aria-live", /polite|assertive/);
  await page.locator("#archive-search").fill("no-match-casefile-query");
  await expect(liveCount).toContainText(/0|NO|no/i);
});

test("search dialog supports keyboard open, Escape close and focus return", async ({ page }) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: /Search records/i });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel("Search terms")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

for (const width of [320, 375, 768, 1280]) {
  test(`archive reflows without page-level horizontal scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
    }));
    expect(dimensions.page, `Unexpected horizontal page overflow: ${JSON.stringify(dimensions)}`)
      .toBeLessThanOrEqual(dimensions.viewport + 1);
  });
}

test("text enlargement to 200 percent does not create page-level horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport + 1);
});

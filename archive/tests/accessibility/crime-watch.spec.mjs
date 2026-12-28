import { expect, test } from "@playwright/test";

test.describe("public crime and abuse research index", () => {
  test("explains its evidence boundary and renders the research taxonomy", async ({ page }) => {
    await page.goto("/crime-watch/");
    await expect(page.getByRole("heading", { name: /Follow the networks/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Investigative coverage" })).toBeVisible();
    for (const name of [
      "Digital piracy ecosystems",
      "Music and media exploitation",
      "Film and audiovisual abuse",
      "Online fraud and financial deception",
      "Scams and social engineering",
      "Abusive platforms and infrastructure",
      "Data exposure and identity abuse",
      "Malware and cyber extortion",
      "Illicit online marketplaces",
    ]) {
      await expect(page.getByRole("heading", { name })).toBeVisible();
    }
    await expect(page.getByText("Allegation is not proof.", { exact: true })).toBeVisible();
    await expect(page.getByText("No piracy directory.", { exact: true })).toBeVisible();
  });

  test("links to the private workspace without exposing a fake login form", async ({ page }) => {
    await page.goto("/workspace/");
    await expect(page.getByRole("heading", { name: /Build the record/i })).toBeVisible();
    await expect(page.getByText(/Private workspace sign-in is not yet configured/i)).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
  });
});

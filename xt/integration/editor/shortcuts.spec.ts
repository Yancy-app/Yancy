import { test, expect } from "@playwright/test";

test("shortcuts open database lists and website paths in the editor", async ({ page }) => {
  await page.goto("/yancy/");

  const pages = page.getByRole("link", { name: "Pages", exact: true }).first();
  const website = page.getByRole("link", { name: "Multi-block page" });
  await expect(pages).toHaveAttribute("href", "/yancy/database/pages");
  await expect(website).toHaveAttribute("href", "/yancy/website/multi?view=/wide&view=two#example");

  await pages.click();
  await expect(page).toHaveURL(/\/yancy\/database\/pages$/);
  await expect(page.getByRole("region", { name: "Database Editor" })).toContainText("pages");
  await page.reload();
  await expect(page.getByRole("region", { name: "Database Editor" })).toContainText("pages");

  await website.click();
  await expect(page).toHaveURL(/\/yancy\/website\/multi\?view=\/wide&view=two#example$/);
  await expect(page.locator("#content-view")).toHaveAttribute("src", "/multi?view=/wide&view=two#example");
  await page.reload();
  await expect(page.locator("#content-view")).toHaveAttribute("src", "/multi?view=/wide&view=two#example");

  await page.goBack();
  await expect(page).toHaveURL(/\/yancy\/database\/pages$/);
  await expect(page.getByRole("region", { name: "Database Editor" })).toContainText("pages");
});

test("a normalized site path cannot navigate the preview to another host", async ({ page }) => {
  await page.route("**/yancy/", async (route) => {
    const response = await route.fetch();
    const shortcuts = JSON.stringify([
      { label: "Site path", url: "/folder/..//outside.invalid" },
    ]).replaceAll('"', "&quot;");
    const body = (await response.text()).replace(
      /data-shortcuts="[^"]*"/,
      `data-shortcuts="${shortcuts}"`,
    );
    await route.fulfill({ response, body });
  });
  const outsideRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "outside.invalid") {
      outsideRequests.push(request.url());
    }
  });

  await page.goto("/yancy/");
  await page.getByRole("link", { name: "Site path" }).click();
  const origin = new URL(page.url()).origin;
  await expect(page.locator("#content-view")).toHaveAttribute(
    "src",
    `${origin}//outside.invalid`,
  );
  expect(outsideRequests).toEqual([]);
});

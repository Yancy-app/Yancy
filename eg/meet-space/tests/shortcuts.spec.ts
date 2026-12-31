import { test, expect } from "@playwright/test";
import ContentEditor from "../../../xt/integration/pages/ContentEditor";
import DatabaseEditor from "../../../xt/integration/pages/DatabaseEditor";

test.describe("sidebar shortcuts", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/yancy");
  });

  test("open a database list in the editor", async ({ page }) => {
    const shortcut = page.getByRole("link", { name: "Manage news posts" });
    await expect(shortcut).toHaveAttribute(
      "href",
      "/yancy/database/news_posts",
    );
    await shortcut.click();

    const database = new DatabaseEditor(page);
    await expect(page).toHaveURL(/\/yancy\/database\/news_posts$/);
    await expect(
      database.editor.getByRole("heading", { name: "news_posts" }),
    ).toBeVisible();

    await page.reload();
    await expect(
      database.editor.getByRole("heading", { name: "news_posts" }),
    ).toBeVisible();
  });

  test("open a site page in the website preview", async ({ page }) => {
    const shortcut = page.getByRole("link", { name: "Public news page" });
    await expect(shortcut).toHaveAttribute("href", "/yancy/website/news");
    await shortcut.click();

    const editor = new ContentEditor(page);
    await expect(page).toHaveURL(/\/yancy\/website\/news$/);
    await expect(
      editor.websiteDocument.getByRole("heading", { name: "News" }),
    ).toBeVisible();

    await page.reload();
    await expect(
      editor.websiteDocument.getByRole("heading", { name: "News" }),
    ).toBeVisible();
  });
});

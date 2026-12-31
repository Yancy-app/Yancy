// XXX: This should be an e2e test and should NOT be mocking API requests...

import { test, expect } from "@playwright/test";
import EditorPage from "../pages/ContentEditor";

test.describe("inline content editor", () => {
  test.describe("editor initial page", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("/yancy");
    });

    test("initial page shows content panel", async ({ page }) => {
      const editor = new EditorPage(page);
      await expect(editor.websiteTabLabel).toBeVisible();
      await expect(editor.websiteTabPanel).toBeVisible();
    });
  });

  test.describe("content panel", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("/yancy");
      const editor = new EditorPage(page);
      await editor.websiteTabLabel.click();
    });

    test("content panel shows app routes", async ({ page }) => {
      const editor = new EditorPage(page);
      const pageItems = editor.websiteTabPanel.locator("ul");
      const demoRouteNames = ["index", "multi-blocks", "artist-page"];
      for (const name of demoRouteNames) {
        await expect(pageItems).toHaveText(new RegExp(name));
      }
    });

    test("content panel can navigate to pages", async ({ page }) => {
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("multi-blocks").click();
      expect(editor.websiteFrame).toHaveAttribute("src", "/multi");
    });
  });

  test.describe("content frame", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("/yancy");
      const editor = new EditorPage(page);
      await editor.websiteTabLabel.click();
      await editor.websiteTabPanel.getByText("index").click();
    });

    test("shows default block content", async ({ page }) => {
      const editor = new EditorPage(page);
      await expect(editor.websiteDocument.locator("body")).toContainText(
        "default landing page content",
      );
    });

    test("can edit a block's content", async ({ page, request }) => {
      const editor = new EditorPage(page);
      const block = editor.websiteDocument.locator("y-block[name=landing]");
      expect(block).toHaveAttribute("contenteditable");
      await block.fill("New landing page content");
      await editor.waitForSave();

      const res = await request.get(
        "/yancy/api/blocks?name=landing&path=" + encodeURIComponent("/"),
      );
      expect(res.ok()).toBeTruthy();
      const apiBlocks = await res.json();
      expect(apiBlocks).toEqual(
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({
              name: "landing",
              path: "/",
              content: "New landing page content",
            }),
          ]),
        }),
      );
      await request.delete(`/yancy/api/blocks/${apiBlocks.items[0].block_id}`);
    });

    test("editable limited tags", async ({ page, request }) => {
      const editor = new EditorPage(page);
      const url = "/fixture/restrict-editable";
      await editor.openPage(url);

      const block = editor.websiteDocument.locator("y-block[name=schedule]");
      expect(block).not.toHaveAttribute("contenteditable");
      const cell = block.locator("tbody tr:first-child td:first-of-type");
      expect(cell).toHaveAttribute("contenteditable");
      const cellContent = "99";
      await cell.fill(cellContent);

      await editor.waitForSave();
      const res = await request.get(
        "/yancy/api/blocks?name=schedule&path=" + encodeURIComponent(url),
      );
      expect(res.ok()).toBeTruthy();
      const apiBlocks = await res.json();
      expect(apiBlocks).toEqual(
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({
              content: expect.stringContaining(`<td>${cellContent}</td>`),
            }),
          ]),
        }),
      );
      await request.delete(`/yancy/api/blocks/${apiBlocks.items[0].block_id}`);
    });

    test.describe("editor toolbar", () => {
      test.beforeEach(async ({ page }) => {
        await page.goto("/yancy");
        const editor = new EditorPage(page);
        await editor.websiteTabLabel.click();
        await editor.websiteTabPanel.getByText("index").click();
      });

      test("clicking in content document updates text toolbar", async ({
        page,
      }) => {
        const editor = new EditorPage(page);
        const landingBlock = editor.websiteDocument.locator(
          "y-block[name=landing]",
        );
        await landingBlock.click();
        expect(editor.textTagSelect).toBeVisible();
        expect(editor.textTagSelect).toBeEnabled();
        await expect(editor.textTagSelect).toHaveValue("p");

        await landingBlock.locator("h1").click();
        expect(editor.textTagSelect).toBeEnabled();
        await expect(editor.textTagSelect).toHaveValue("h1");

        // XXX: Need slight delay to allow parent editor to be updated
        await editor.websiteDocument.getByText("outside").click({ delay: 50 });
        expect(editor.textTagSelect).toBeDisabled();
      });

      test("modify block text style", async ({ page, request }) => {
        const editor = new EditorPage(page);
        const landingBlock = editor.websiteDocument.locator(
          "y-block[name=landing]",
        );
        await landingBlock.locator("h1").click();
        await editor.textTagSelect.selectOption("h2");
        await expect(landingBlock.locator("h2")).toBeVisible();

        await editor.waitForSave();
        const res = await request.get(
          "/yancy/api/blocks?name=landing&path=" + encodeURIComponent("/"),
        );
        expect(res.ok()).toBeTruthy();
        const apiBlocks = await res.json();
        expect(apiBlocks).toEqual(
          expect.objectContaining({
            items: expect.arrayContaining([
              expect.objectContaining({
                name: "landing",
                path: "/",
                content: expect.stringMatching("<h2>This is an H1</h2>"),
              }),
            ]),
          }),
        );
        await request.delete(
          `/yancy/api/blocks/${apiBlocks.items[0].block_id}`,
        );
      });
    });
  });
});

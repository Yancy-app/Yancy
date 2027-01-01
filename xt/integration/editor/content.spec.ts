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
    });

    test("content panel shows app routes", async ({ page }) => {
      const editor = new EditorPage(page);
      const pageItems = editor.websiteTabPanel.getByRole("link");
      const texts = await pageItems.allTextContents();
      const demoRouteNames = ["index", "multi-blocks", "artist-page"];
      for (const name of demoRouteNames) {
        expect(texts.some((text) => text.includes(name))).toBe(true);
      }
    });

    test("content panel can navigate to pages", async ({ page }) => {
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("multi-blocks").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/multi");
    });
  });

  test.describe("content frame", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("/yancy");
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("index").click();
    });

    test("shows the page title and focuses its editable areas", async ({ page }) => {
      await page.route(/\/(?:multi)?$/, async (route) => {
        const response = await route.fetch();
        const title = new URL(route.request().url()).pathname === "/multi"
          ? "Multi-block page"
          : "Home page";
        const body = (await response.text()).replace(
          /<title>.*?<\/title>/,
          `<title>${title}</title>`,
        );
        await route.fulfill({ response, body });
      });

      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("multi-blocks").click();
      const title = page.getByRole("button", { name: "Multi-block page" });
      await expect(title).toBeVisible();
      await title.click();
      for (const name of ["hero", "left", "right"]) {
        await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
      }
      await page.getByRole("menuitem", { name: "right", exact: true }).click();
      await expect(
        editor.websiteDocument.locator('y-block[name="right"] [contenteditable="true"]'),
      ).toBeFocused();

      await editor.websiteTabPanel.getByText("index", { exact: false }).click();
      await expect(page.getByRole("button", { name: "Home page" })).toBeVisible();
      await page.getByRole("button", { name: "Home page" }).click();
      await expect(page.getByRole("menuitem", { name: "landing" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "right" })).toHaveCount(0);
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
      const editable = block.locator('[contenteditable="true"]').first();
      await editable.fill("New landing page content");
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
              content: "<p>New landing page content</p>",
            }),
          ]),
        }),
      );
      await request.delete(`/yancy/api/blocks/${apiBlocks.items[0].block_id}`);
    });

    // This feature is not yet implemented in the Tiptap-based content field.
    test.skip("editable limited tags", async ({ page, request }) => {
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
        await editor.websiteTabPanel.getByText("index").click();
      });

      test("clicking in content document updates text toolbar", async ({
        page,
      }) => {
        const editor = new EditorPage(page);
        const landingBlock = editor.websiteDocument.locator(
          "y-block[name=landing]",
        );
        const targetText = "This is just sitting here because...";
        const paragraph = landingBlock.getByText(targetText).first();
        await paragraph.click();
        await expect(editor.textStyleButton).toBeVisible();
        await expect(editor.textStyleButton).toBeEnabled();
        await expect(editor.textStyleButton).toHaveText("Body Text");

        await editor.selectTextStyle("Heading 1");
        await expect(
          landingBlock.locator("h1").filter({ hasText: targetText }),
        ).toBeVisible();
        await expect(editor.textStyleButton).toHaveText("Heading 1");

        // Click a different paragraph to move the selection off the heading
        await landingBlock
          .getByText("This is the default landing page content.")
          .first()
          .click({ delay: 50 });
        await expect(editor.textStyleButton).toHaveText("Body Text");
      });

      test("modify block text style", async ({ page, request }) => {
        const editor = new EditorPage(page);
        const landingBlock = editor.websiteDocument.locator(
          "y-block[name=landing]",
        );
        const targetText = "This is the default landing page content.";
        const paragraph = landingBlock.getByText(targetText).first();
        await paragraph.click();
        await editor.selectTextStyle("Heading 2");
        await expect(
          landingBlock.locator("h2").filter({ hasText: targetText }),
        ).toBeVisible();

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
                content: expect.stringMatching(
                  "<h2>This is the default landing page content.</h2>",
                ),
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

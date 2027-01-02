import { test, expect } from "@playwright/test";

test.describe("content editor link toolbar", () => {
  test("positions the link popover beside the selected text", async ({ page }) => {
    await page.goto("/yancy/");
    await page.getByRole("link", { name: /index/i }).first().click();

    const frame = page.frameLocator("#content-view");
    const paragraph = frame.locator('y-block[name="landing"] p').nth(1);
    await paragraph.click();
    await paragraph.evaluate((element) => {
      const range = document.createRange();
      range.setStart(element.firstChild!, 0);
      range.setEnd(element.firstChild!, 4);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await frame.getByRole("button", { name: "Link" }).click();
    const input = frame.getByRole("textbox", { name: "Link URL" });
    await expect(input).toBeVisible();
    await expect(frame.getByRole("link", { name: "Follow link" })).toHaveCount(0);
    const textBox = await paragraph.boundingBox();
    const selectionEnd = await paragraph.evaluate((element) => {
      const range = document.createRange();
      range.setStart(element.firstChild!, 0);
      range.setEnd(element.firstChild!, 4);
      return range.getBoundingClientRect().right - element.getBoundingClientRect().left;
    });
    const popover = frame.locator('[data-scope="popover"][data-part="content"]');
    await expect.poll(async () => {
      const box = await popover.boundingBox();
      return Math.abs(box!.x - (textBox!.x + selectionEnd));
    }).toBeLessThan(12);
    const popoverBox = await popover.boundingBox();
    expect(popoverBox!.y >= textBox!.y + textBox!.height ||
      popoverBox!.y + popoverBox!.height <= textBox!.y).toBe(true);
  });

  test("adds a link around selected text", async ({ page, request }) => {
    await page.goto("/yancy/");

    // Open the index page in the content editor
    await page.getByRole("link", { name: /index/i }).first().click();

    const frame = page.frameLocator("#content-view");
    const paragraph = frame.locator('y-block[name="landing"] p').nth(1);
    await paragraph.waitFor();
    await paragraph.click();
    const paragraphs = frame.locator('y-block[name="landing"] p');
    const paragraphCount = await paragraphs.count();
    await paragraph.selectText();

    const linkButton = frame.getByRole("button", { name: "Link" });
    await expect(linkButton).toBeVisible();
    await linkButton.click();

    const urlInput = frame.getByRole("textbox", { name: "Link URL" });
    await urlInput.fill("https://example.com");
    await expect(urlInput).toHaveValue("https://example.com");

    // IME confirmation must not submit the link.
    await urlInput.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(urlInput).toBeVisible();
    await urlInput.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
    await expect(urlInput).toBeVisible();
    await urlInput.press("Enter");

    await expect(
      frame.locator('y-block[name="landing"] a'),
    ).toHaveAttribute("href", "https://example.com");
    await expect(paragraphs).toHaveCount(paragraphCount);
    await expect(paragraph).toHaveText("This is the default landing page content.");

    // Wait for the auto-save to finish
    const saveResponse = await page.waitForResponse(
      (resp) =>
        resp.url().includes("/yancy/api/blocks") &&
        resp.request().method() === "POST",
    );
    expect(saveResponse.ok()).toBeTruthy();

    // Wait for the save indicator to settle
    const status = page.getByRole("status");
    await expect(status.getByTitle("Saved")).toBeVisible();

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
            content: expect.stringContaining(
              '<a target="_blank" href="https://example.com">This is the default landing page content.</a>',
            ),
          }),
        ]),
      }),
    );

    // A caret inside a link should update the entire link, not just future text.
    const link = frame.locator('y-block[name="landing"] a');
    await link.click();
    await linkButton.click();
    await expect(urlInput).toHaveValue("https://example.com");
    const external = frame.getByRole("link", { name: "Follow link" });
    await expect(external).toHaveAttribute("target", "_blank");
    await page.context().route("https://example.com/", (route) => route.fulfill({ body: "Destination" }));
    const opened = page.waitForEvent("popup");
    await external.click();
    const destination = await opened;
    await expect(destination).toHaveURL("https://example.com/");
    await destination.close();
    await urlInput.fill("/multi");
    const updateResponse = page.waitForResponse(
      (resp) => resp.url().includes("/yancy/api/blocks") &&
        resp.request().method() === "PUT",
    );
    await frame.getByRole("button", { name: "Apply" }).click();
    await expect(link).toHaveAttribute("href", "/multi");
    expect((await updateResponse).ok()).toBeTruthy();
    await expect(status.getByTitle("Saved")).toBeVisible();
    const updated = await request.get(
      "/yancy/api/blocks?name=landing&path=" + encodeURIComponent("/"),
    );
    expect((await updated.json()).items[0].content).toContain('href="/multi"');

    let release!: () => void;
    let notifySave!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const saveStarted = new Promise<void>((resolve) => { notifySave = resolve; });
    await page.route("**/yancy/api/blocks/*", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      notifySave();
      await held;
      await route.continue();
    });
    try {
      // The fixed toolbar overlays the top of the page while the editor is
      // focused, so click a paragraph below it to place the caret.
      await frame.locator('y-block[name="landing"] p').last().click();
      await page.keyboard.type("x");
      await saveStarted;
      await link.click();
      await linkButton.click();
      const follow = frame.getByRole("link", { name: "Follow link" });
      await expect(follow).toHaveAttribute("href", "/multi");
      await expect(follow).toHaveAttribute("target", "_self");
      await follow.click();
      await expect(page.getByText("Please resolve any unsaved changes before leaving this page.")).toBeVisible();
      await expect(link).toBeVisible();
      release();
      await expect(status.getByTitle("Saved")).toBeVisible();
      await follow.click();
      await expect(frame.locator('y-block[name="hero"]')).toBeVisible();
      await expect(page).toHaveURL(/\/yancy\/website\/multi$/);
    } finally {
      release();
    }

    await request.delete(`/yancy/api/blocks/${apiBlocks.items[0].block_id}`);
  });
});

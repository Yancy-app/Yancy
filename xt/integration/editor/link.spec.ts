import { test, expect } from "@playwright/test";

test.describe("content editor link toolbar", () => {
  test("adds a link around selected text", async ({ page, request }) => {
    await page.goto("/yancy/");

    // Open the index page in the content editor
    await page.getByRole("link", { name: /index/i }).first().click();

    const frame = page.frameLocator("#content-view");
    const paragraph = frame.locator('y-block[name="landing"] p').nth(1);
    await paragraph.waitFor();
    await paragraph.click();
    await paragraph.selectText();

    const linkButton = frame.getByRole("button", { name: "Link" });
    await expect(linkButton).toBeVisible();
    await linkButton.click();

    const urlInput = frame.getByRole("textbox", { name: "Link URL" });
    await urlInput.fill("https://example.com");
    await expect(urlInput).toHaveValue("https://example.com");

    await frame.getByRole("button", { name: "Apply" }).click();

    await expect(
      frame.locator('y-block[name="landing"] a'),
    ).toHaveAttribute("href", "https://example.com");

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

    await request.delete(`/yancy/api/blocks/${apiBlocks.items[0].block_id}`);
  });
});

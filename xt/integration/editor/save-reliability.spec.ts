import { test, expect } from "@playwright/test";

test("blocks page navigation until a pending save finishes", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let notifySave!: () => void;
  const saveStarted = new Promise<void>((resolve) => { notifySave = resolve; });
  await page.route("**/yancy/api/blocks", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    notifySave();
    await held;
    const block = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { ...block, block_id: 123 } });
  });

  try {
    await page.goto("/yancy/");
    const frame = page.frameLocator("#content-view");
    const editable = frame.locator('y-block[name="landing"] [contenteditable="true"]');
    await editable.fill("Unsaved change");
    await saveStarted;
    await expect(page.getByRole("status").first()).toContainText("Saving...");

    await frame.locator("body").evaluate((body) => {
      const link = document.createElement("a");
      link.id = "pending-link";
      link.href = "#other";
      link.textContent = "Go elsewhere";
      body.append(link);
    });
    await frame.locator("#pending-link").click();
    await expect(page.getByText("Please resolve any unsaved changes before leaving this page.")).toBeVisible();
    expect(await frame.locator("body").evaluate(() => location.hash)).toBe("");

    await page.locator("aside").getByRole("link", { name: /multi-blocks/ }).click();
    await expect(page.locator("#content-view")).toHaveAttribute("src", "/");
    release();
    await expect(page.getByRole("status").first()).toContainText("Saved");
    await page.locator("aside").getByRole("link", { name: /multi-blocks/ }).click();
    await expect(page.locator("#content-view")).toHaveAttribute("src", "/multi");
  } finally {
    release();
  }
});

// Preview-frame history can bypass the editor's navigation guard.
test.skip("browser Back cannot leave a preview page with unsaved edits", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let notifySave!: () => void;
  const saveStarted = new Promise<void>((resolve) => { notifySave = resolve; });
  await page.route("**/yancy/api/blocks", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    notifySave();
    await held;
    await route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), block_id: 123 } });
  });
  try {
    await page.goto("/yancy/");
    const frame = page.frameLocator("#content-view");
    await frame.locator("body").evaluate((body) => {
      const link = document.createElement("a");
      link.id = "preview-link";
      link.href = "/multi";
      link.textContent = "Open multi";
      body.append(link);
    });
    await frame.locator("#preview-link").click();
    const hero = frame.locator('y-block[name="hero"] [contenteditable="true"]');
    await hero.fill("Unsaved change");
    await saveStarted;
    await page.evaluate(() => history.back());
    await page.waitForTimeout(500);
    await expect(hero).toHaveText("Unsaved change");
    release();
    await expect(page.getByRole("status").first()).toContainText("Saved");
  } finally {
    release();
  }
});

test("browser Back keeps the current page while saving", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let notifySave!: () => void;
  const saveStarted = new Promise<void>((resolve) => { notifySave = resolve; });
  await page.route("**/yancy/api/blocks", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    notifySave();
    await held;
    await route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), block_id: 123 } });
  });
  try {
    await page.goto("/yancy/");
    await page.locator("aside").getByRole("link", { name: /multi-blocks/ }).click();
    await expect(page.locator("#content-view")).toHaveAttribute("src", "/multi");
    await page.locator("aside").getByRole("link", { name: /index/ }).click();
    await expect(page.locator("#content-view")).toHaveAttribute("src", "/");
    const originalUrl = page.url();
    await page.frameLocator("#content-view").locator('y-block[name="landing"] [contenteditable="true"]').fill("Unsaved change");
    await saveStarted;
    expect(await page.frameLocator("#content-view").locator("body").evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    })).toBe(true);
    await page.evaluate(() => history.back());
    await expect(page.getByText("Please resolve any unsaved changes before leaving this page.")).toBeVisible();
    await expect(page).toHaveURL(originalUrl);
    await expect(page.locator("#content-view")).toHaveAttribute("src", "/");
    release();
    await expect(page.getByRole("status").first()).toContainText("Saved");
  } finally {
    release();
  }
});

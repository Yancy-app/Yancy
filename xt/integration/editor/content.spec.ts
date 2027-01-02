// XXX: This should be an e2e test and should NOT be mocking API requests...

import { test, expect, type Page } from "@playwright/test";
import EditorPage from "../pages/ContentEditor";

async function mockArtists(page: Page, items: Array<{ slug?: string }> = [{ slug: "first-artist" }, { slug: "second-artist" }]) {
  let artistPageId: number;
  await page.route("**/yancy/api/pages*", async (route) => {
    const response = await route.fetch();
    const list = await response.json();
    const artist = list.items.find((item: { name: string }) => item.name === "artist-page");
    artistPageId = artist.page_id;
    artist.params = JSON.stringify({ schema: "artists" });
    await route.fulfill({ response, json: list });
  });
  await page.route("**/yancy/api-preview/*", (route) => {
    const url = new URL(route.request().url());
    if (Number(url.pathname.split("/").at(-1)) !== artistPageId) return route.fallback();
    const search = url.searchParams.get("search")?.toLowerCase();
    const values = url.searchParams.get("values");
    const slug = values ? JSON.parse(values).slug : undefined;
    const matches = slug !== undefined ? items.filter((item) => item.slug === slug)
      : search ? items.filter((item) => item.slug?.toLowerCase().includes(search)) : items;
    return route.fulfill({ json: { items: matches.slice(0, 10), total: matches.length, label_field: "slug" } });
  });
  await page.reload();
}
async function choosePreviewItem(page: Page, path: string) {
  const picker = page.getByRole("combobox", { name: "Preview item" });
  await picker.fill(path.split("/").at(-1) ?? "");
  await page.getByRole("option", { name: path.split("/").at(-1), exact: true }).click();
}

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

    test("names the New Page dialog and its close button", async ({ page }) => {
      await page.getByRole("button", { name: "New Page" }).click();
      const dialog = page.getByRole("dialog", { name: "Edit Page" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();
    });

    test("uses the first schema item for route placeholders", async ({ page }) => {
      await mockArtists(page);
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
    });

    test("resolves a placeholder route opened directly", async ({ page }) => {
      await mockArtists(page);
      const requests: string[] = [];
      page.on("request", (request) => requests.push(new URL(request.url()).pathname));
      await page.goto("/yancy/website/artist/:slug");
      await expect(page.locator("#content-view")).toHaveAttribute("src", "/artist/first-artist", { timeout: 3000 });
      expect(requests).not.toContain("/artist/:slug");
    });

    test("finds a placeholder route beyond the first page of routes", async ({ page }) => {
      await mockArtists(page);
      await page.route("**/yancy/api/pages*", async (route) => {
        const url = new URL(route.request().url());
        const offset = Number(url.searchParams.get("$offset") || 0);
        const limit = Number(url.searchParams.get("$limit") || 10);
        const response = await route.fetch({ url: `${url.origin}/yancy/api/pages` });
        const list = await response.json();
        const artist = list.items.find((item: { name: string }) => item.name === "artist-page");
        artist.params = JSON.stringify({ schema: "artists" });
        const items = [
          ...Array.from({ length: 10 }, (_, index) => ({ page_id: 1000 + index, name: `other-${index}`, pattern: `/other-${index}` })),
          artist,
        ];
        await route.fulfill({ response, json: { items: items.slice(offset, offset + limit), offset, total: items.length } });
      });
      await page.goto("/yancy/website/artist/:slug");
      await expect(page.locator("#content-view")).toHaveAttribute("src", "/artist/first-artist", { timeout: 3000 });
    });

    test("waits for page metadata before opening a placeholder shortcut", async ({ page }) => {
      await mockArtists(page);
      await page.route("**/yancy/", async (route) => {
        const response = await route.fetch();
        const shortcuts = JSON.stringify([{ label: "Artist shortcut", url: "/artist/:slug" }]).replaceAll('"', "&quot;");
        await route.fulfill({ response, body: (await response.text()).replace(/data-shortcuts="[^"]*"/, `data-shortcuts="${shortcuts}"`) });
      });
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const requested = new Promise<void>((resolve) => { started = resolve; });
      await page.route("**/yancy/api/pages*", async (route) => {
        started();
        await held;
        const response = await route.fetch();
        const list = await response.json();
        list.items.find((item: { name: string }) => item.name === "artist-page").params = JSON.stringify({ schema: "artists" });
        await route.fulfill({ response, json: list });
      });
      try {
        await page.goto("/yancy/");
        await requested;
        await page.getByRole("link", { name: "Artist shortcut" }).click();
        await expect(page.locator("#content-view")).toHaveAttribute("src", "/");
        release();
        await expect(page.locator("#content-view")).toHaveAttribute("src", "/artist/first-artist");
      } finally {
        release();
      }
    });

    test("a later navigation is not replaced by a slow initial page request", async ({ page }) => {
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const requested = new Promise<void>((resolve) => { started = resolve; });
      await page.route("**/yancy/api/pages*", async (route) => {
        started();
        await held;
        await route.continue();
      });
      try {
        await page.goto("/yancy/website/artist/:slug");
        await requested;
        await page.getByRole("link", { name: "Multi-block page" }).click();
        await expect(page.locator("#content-view")).toHaveAttribute("src", "/multi?view=/wide&view=two#example", { timeout: 3000 });
        release();
        await expect(page.getByRole("link", { name: /artist-page/ })).toBeVisible();
        await expect(page).toHaveURL(/\/yancy\/website\/multi\?view=\/wide&view=two#example$/);
        await expect(page.locator("#content-view")).toHaveAttribute("src", "/multi?view=/wide&view=two#example");
      } finally {
        release();
      }
    });

    test("a later navigation is not replaced by a slow initial item request", async ({ page }) => {
      await mockArtists(page);
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const requested = new Promise<void>((resolve) => { started = resolve; });
      await page.route("**/yancy/api-preview/*", async (route) => {
        started();
        await held;
        await route.fulfill({ json: { items: [{ slug: "first-artist" }], offset: 0, total: 1 } });
      });
      try {
        await page.goto("/yancy/website/artist/:slug");
        await requested;
        const editor = new EditorPage(page);
        await editor.websiteTabPanel.getByText("multi-blocks").click();
        await expect(editor.websiteFrame).toHaveAttribute("src", "/multi", { timeout: 3000 });
        release();
        await expect(page).toHaveURL(/\/yancy\/website\/multi$/);
        await expect(editor.websiteFrame).toHaveAttribute("src", "/multi");
      } finally {
        release();
      }
    });

    test("releases a superseded navigation lock when the next route fails", async ({ page }) => {
      await mockArtists(page);
      await page.route("**/yancy/api/pages*", async (route) => {
        const response = await route.fetch();
        const list = await response.json();
        list.items.find((item: { name: string }) => item.name === "artist-page").params = JSON.stringify({ schema: "artists" });
        list.items.push({ page_id: 999, name: "empty-page", pattern: "/empty/:slug", params: JSON.stringify({ schema: "empty" }) });
        list.total = list.items.length;
        await route.fulfill({ response, json: list });
      });
      await page.route("**/yancy/api-preview/999*", (route) => route.fulfill({ json: { items: [], offset: 0, total: 0 } }));
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const requested = new Promise<void>((resolve) => { started = resolve; });
      await page.route("**/yancy/api-preview/*", async (route) => {
        if (new URL(route.request().url()).pathname.endsWith("/999")) return route.fallback();
        started();
        await held;
        await route.fulfill({ json: { items: [{ slug: "first-artist" }], offset: 0, total: 1 } }).catch(() => {});
      });
      try {
        await page.reload();
        const editor = new EditorPage(page);
        await expect(page.getByRole("button", { name: "Untitled page page outline" })).toBeVisible();
        await editor.websiteTabPanel.getByText("artist-page").click();
        await requested;
        await editor.websiteTabPanel.getByText("empty-page").click();
        await expect(page.getByRole("alert")).toHaveText("No items found for this page.");
        await expect.poll(() => editor.websiteDocument.locator("body").evaluate((body) => (body as HTMLElement).inert)).toBe(false);
        await expect(editor.websiteFrame).toHaveAttribute("src", "/");
      } finally {
        release();
      }
    });

    test("shows an error if pages cannot be loaded for a direct placeholder route", async ({ page }) => {
      await page.route("**/yancy/api/pages*", (route) => route.abort());
      await page.goto("/yancy/website/artist/:slug");
      await expect(page.getByRole("alert")).toHaveText("Could not load pages.", { timeout: 3000 });
      await expect(page.locator("#content-view")).toHaveAttribute("src", "/");
    });

    test("keeps a direct URL that contains a literal colon", async ({ page }) => {
      await mockArtists(page);
      await page.goto("/yancy/website/artist/12:30");
      await expect(page.locator("#content-view")).toHaveAttribute("src", "/artist/12:30", { timeout: 3000 });
    });



    test("loads at most ten items when opening a placeholder route", async ({ page }) => {
      await mockArtists(page);
      const requests: string[] = [];
      await page.route("**/yancy/api-preview/*", (route) => {
        requests.push(route.request().url());
        const items = Array.from({ length: 10 }, (_, index) => ({ slug: `artist-${index}` }));
        return route.fulfill({ json: { items, total: 25 } });
      });
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/artist-0");
      expect(requests).toHaveLength(1);
    });

    test("can choose items beyond the first API page", async ({ page }) => {
      await mockArtists(page, Array.from({ length: 11 }, (_, index) => ({ slug: `artist-${index}` })));
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await choosePreviewItem(page, "/artist/artist-10");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/artist-10");
    });

    test("restores a selected item beyond the first ten after reload", async ({ page }) => {
      await mockArtists(page, Array.from({ length: 25 }, (_, index) => ({ slug: `artist-${index}` })));
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await choosePreviewItem(page, "/artist/artist-20");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/artist-20");
      await page.reload();
      await expect(page.getByRole("combobox", { name: "Preview item" })).toHaveValue("artist-20");
    });

    test("restores the exact item when ten other slugs contain its value", async ({ page }) => {
      await mockArtists(page, [
        ...Array.from({ length: 10 }, (_, index) => ({ slug: `artist-20-extra-${index}` })),
        { slug: "artist-20" },
      ]);
      await page.goto("/yancy/website/artist/artist-20");
      await expect(page.getByRole("combobox", { name: "Preview item" })).toHaveValue("artist-20", { timeout: 3000 });
    });

    test("searches with the typed value, not the whole displayed path", async ({ page }) => {
      await mockArtists(page);
      const searches: string[] = [];
      await page.route("**/yancy/api-preview/*", (route) => {
        const search = new URL(route.request().url()).searchParams.get("search");
        if (search) searches.push(search);
        return route.fallback();
      });
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
      await page.getByRole("combobox", { name: "Preview item" }).press("End");
      await page.keyboard.type("second");
      await expect.poll(() => searches.at(-1)).toBe("first-artistsecond");
      expect(searches).not.toContain("/artist/first-artist");
    });

    test("ignores an older search response", async ({ page }) => {
      await mockArtists(page);
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const requested = new Promise<void>((resolve) => { started = resolve; });
      await page.route("**/yancy/api-preview/*", async (route) => {
        const search = new URL(route.request().url()).searchParams.get("search");
        if (search === "slow") {
          started();
          await held;
          await route.fulfill({ json: { items: [{ slug: "slow" }], total: 1 } }).catch(() => {});
        } else if (search === "fast") {
          await route.fulfill({ json: { items: [{ slug: "fast" }], total: 1 } });
        } else {
          await route.fallback();
        }
      });
      try {
        const editor = new EditorPage(page);
        await editor.websiteTabPanel.getByText("artist-page").click();
        await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
        const picker = page.getByRole("combobox", { name: "Preview item" });
        await picker.fill("slow");
        await requested;
        await picker.fill("fast");
        await expect(page.getByRole("option", { name: "/artist/fast" })).toBeVisible();
        release();
        await expect(page.getByRole("option", { name: "/artist/slow" })).toHaveCount(0);
        await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
      } finally {
        release();
      }
    });

    test("reports a search error and allows another search", async ({ page }) => {
      await mockArtists(page);
      await page.route("**/yancy/api-preview/*", (route) => {
        if (new URL(route.request().url()).searchParams.get("search") === "broken") {
          return route.fulfill({ status: 500, body: "Error" });
        }
        return route.fallback();
      });
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
      const picker = page.getByRole("combobox", { name: "Preview item" });
      await picker.fill("broken");
      await expect(page.getByText("Could not load preview items. Try again.")).toBeVisible();
      await picker.fill("second");
      await expect(page.getByRole("option", { name: "second-artist" })).toBeVisible();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
    });

    test("skips items that lack a placeholder field", async ({ page }) => {
      await mockArtists(page, [{ slug: "first-artist" }, {}, { slug: "third-artist" }]);
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist", { timeout: 3000 });
      await choosePreviewItem(page, "/artist/third-artist");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/third-artist");
    });

    test("does not open a placeholder route when its schema has no items", async ({ page }) => {
      await mockArtists(page, []);
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(page.getByText("No items found for this page.")).toBeVisible({ timeout: 3000 });
      await expect(editor.websiteFrame).toHaveAttribute("src", "/");
    });

    test("restores the picker when another route pattern also matches", async ({ page }) => {
      await mockArtists(page);
      await page.route("**/yancy/api/pages*", async (route) => {
        const response = await route.fetch();
        const list = await response.json();
        list.items.find((item: { name: string }) => item.name === "artist-page").params = JSON.stringify({ schema: "artists" });
        list.items.push({ page_id: 999, name: "other", pattern: "/artist/:id", params: JSON.stringify({ schema: "other" }) });
        list.total = list.items.length;
        await route.fulfill({ response, json: list });
      });
      await page.route("**/yancy/api-preview/999*", (route) => route.fulfill({
        json: { items: [{ id: "different" }], offset: 0, total: 1 },
      }));
      await page.goto("/yancy/website/artist/second-artist");
      await expect(page.getByRole("combobox", { name: "Preview item" })).toHaveValue("second-artist", { timeout: 3000 });
    });

    test("keeps the chosen item available after reload", async ({ page }) => {
      await mockArtists(page);
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await choosePreviewItem(page, "/artist/second-artist");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/second-artist");
      await page.reload();
      await expect(page.getByRole("combobox", { name: "Preview item" })).toHaveValue("second-artist", { timeout: 3000 });
    });

    test("does not switch preview items while a save is pending", async ({ page }) => {
      await mockArtists(page);
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const saving = new Promise<void>((resolve) => { started = resolve; });
      await page.route("**/yancy/api/blocks*", async (route) => {
        const method = route.request().method();
        if (method !== "POST" && method !== "PUT") return route.continue();
        started();
        await held;
        if (method === "POST") {
          await route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), block_id: 123 } });
        } else {
          await route.fulfill({ status: 204 });
        }
      });
      try {
        const editor = new EditorPage(page);
        await editor.websiteTabPanel.getByText("artist-page").click();
        await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
        const picker = page.getByRole("combobox", { name: "Preview item" });
        await expect(picker).toHaveValue("first-artist");
        await editor.websiteDocument.locator('y-block[name="landing"] [contenteditable="true"]').fill("Unsaved edit");
        await saving;
        await choosePreviewItem(page, "/artist/second-artist");
        await expect(page.getByText("Please resolve any unsaved changes before leaving this page.")).toBeVisible();
        await expect(picker).toHaveValue("first-artist");
        await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
        release();
        await expect(page.getByRole("status").first()).toContainText("Saved");
        await choosePreviewItem(page, "/artist/second-artist");
        await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/second-artist");
      } finally {
        release();
      }
    });

    test("shows and searches list-column labels while navigating by path", async ({ page }) => {
      await mockArtists(page);
      await page.route("**/yancy/api-preview/*", (route) => {
        const url = new URL(route.request().url());
        const search = url.searchParams.get("search")?.toLowerCase();
        const values = url.searchParams.get("values");
        const artists = [
          { slug: "first-artist", name: "Alice Example" },
          { slug: "second-artist", name: "Bob Example" },
        ];
        const matches = values ? artists.filter((item) => item.slug === JSON.parse(values).slug)
          : search ? artists.filter((item) => item.name.toLowerCase().includes(search)) : artists;
        return route.fulfill({ json: { items: matches, total: matches.length, label_field: "name" } });
      });
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      const picker = page.getByRole("combobox", { name: "Preview item" });
      await expect(picker).toHaveValue("Alice Example");
      const label = page.getByText("Preview item", { exact: true });
      const labelBox = await label.boundingBox();
      const inputBox = await picker.boundingBox();
      expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(inputBox!.x);
      expect(Math.abs(labelBox!.y - inputBox!.y)).toBeLessThan(inputBox!.height);
      await picker.fill("Bob");
      await expect(page.getByRole("option", { name: "Bob Example" })).toBeVisible();
      await picker.press("Enter");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/second-artist");
      await expect(picker).toHaveValue("Bob Example");
      await page.reload();
      await expect(picker).toHaveValue("Bob Example");
    });

    test("loads the label for an uncached item reached inside the iframe", async ({ page }) => {
      await mockArtists(page);
      await page.route("**/yancy/api-preview/*", (route) => {
        const values = new URL(route.request().url()).searchParams.get("values");
        const artists = Array.from({ length: 12 }, (_, i) => ({ slug: `artist-${i}`, name: `Artist ${i}` }));
        const items = values ? artists.filter((item) => item.slug === JSON.parse(values).slug) : artists.slice(0, 10);
        return route.fulfill({ json: { items, total: items.length, label_field: "name" } });
      });
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      const picker = page.getByRole("combobox", { name: "Preview item" });
      await expect(picker).toHaveValue("Artist 0");
      await editor.websiteDocument.locator("body").evaluate(() => { window.location.href = "/artist/artist-11"; });
      await expect(picker).toHaveValue("Artist 11");
    });

    test("filters preview items and selects with the keyboard", async ({ page }) => {
      await mockArtists(page);
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
      const picker = page.getByRole("combobox", { name: "Preview item" });
      await picker.fill("SECOND");
      await expect(page.getByRole("option", { name: "second-artist" })).toBeVisible();
      await expect(page.getByRole("option", { name: "first-artist" })).toHaveCount(0);
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
      await picker.press("Enter");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/second-artist");
      await expect(picker).toHaveValue("second-artist");
    });

    test("shows no matches and restores the selected item on Escape", async ({ page }) => {
      await mockArtists(page);
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
      const picker = page.getByRole("combobox", { name: "Preview item" });
      await picker.fill("not-an-artist");
      await expect(page.getByText("No matching items.")).toBeVisible();
      await expect(page.getByRole("option")).toHaveCount(0);
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await picker.press("Escape");
      await expect(picker).toHaveValue("first-artist");
      await expect(picker).toHaveAttribute("aria-expanded", "false");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
    });

    test("can choose a different item for the preview", async ({ page }) => {
      await mockArtists(page);
      const editor = new EditorPage(page);
      await editor.websiteTabPanel.getByText("artist-page").click();
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/first-artist");
      await choosePreviewItem(page, "/artist/second-artist");
      await expect(editor.websiteFrame).toHaveAttribute("src", "/artist/second-artist");
      await expect(page).toHaveURL(/\/yancy\/website\/artist\/second-artist$/);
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
      const title = page.getByRole("button", { name: "Multi-block page page outline" });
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
      await expect(page.getByRole("button", { name: "Home page page outline" })).toBeVisible();
      await page.getByRole("button", { name: "Home page page outline" }).click();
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

      test("isolates the toolbar and its menu from site styles", async ({ page }) => {
        const editor = new EditorPage(page);
        const paragraph = editor.websiteDocument.locator('y-block[name="landing"] .tiptap p').first();
        await paragraph.click();
        await paragraph.evaluate((element) => {
          const style = document.createElement("style");
          style.textContent = 'button, [role="menuitemradio"] { color: rgb(255, 0, 0) !important; } .tiptap p { color: rgb(0, 128, 0) !important; }';
          element.ownerDocument.body.append(style);
        });
        await expect(paragraph).toHaveCSS("color", "rgb(0, 128, 0)");
        await expect(editor.textStyleButton).not.toHaveCSS("color", "rgb(255, 0, 0)");
        // The toolbar styles come from a linked stylesheet, not an inline <style>.
        // Wait for that stylesheet to load before checking styles, since a linked
        // stylesheet that is still loading would apply after the test interacts.
        const shadowLink = () => paragraph.evaluate((element) => {
          const host = Array.from(element.ownerDocument.querySelectorAll("*"))
            .find((candidate) => candidate.shadowRoot?.querySelector('[role="toolbar"]'));
          const link = host?.shadowRoot?.querySelector('link[rel="stylesheet"]') as HTMLLinkElement | null;
          return {
            loaded: !!link?.sheet,
            links: host?.shadowRoot?.querySelectorAll('link[rel="stylesheet"]').length,
            styles: host?.shadowRoot?.querySelectorAll("style").length,
          };
        });
        await expect.poll(shadowLink).toMatchObject({ loaded: true });
        expect(await shadowLink()).toMatchObject({ links: 1, styles: 0 });
        await editor.textStyleButton.click();
        const heading = editor.websiteDocument.getByRole("menuitemradio", { name: "Heading 1" });
        await expect(heading).toBeVisible();
        await expect(heading).not.toHaveCSS("color", "rgb(255, 0, 0)");
        // The shadow menu receives keyboard focus, so getRootNode works.
        await expect(editor.websiteDocument.getByRole("menu")).toBeFocused();
        await heading.click();
        await expect(editor.textStyleButton).toHaveText("Heading 1");
      });

      test("matches the toolbar theme to the editor page", async ({ page }) => {
        const editor = new EditorPage(page);
        const paragraph = editor.websiteDocument.locator('y-block[name="landing"] .tiptap p').first();
        await paragraph.click();
        const editorTheme = await page.evaluate(() => document.documentElement.dataset.theme);
        const toolbarTheme = await paragraph.evaluate((element) => {
          const host = Array.from(element.ownerDocument.querySelectorAll("*"))
            .find((candidate) => candidate.shadowRoot?.querySelector('[role="toolbar"]'));
          return host?.shadowRoot?.querySelector("[data-theme]")?.getAttribute("data-theme") ?? null;
        });
        expect(editorTheme).toBe("cerberus");
        expect(toolbarTheme).toBe(editorTheme);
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

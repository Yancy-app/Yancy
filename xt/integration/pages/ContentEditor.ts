import {
  expect,
  type Locator,
  type FrameLocator,
  type Page,
} from "@playwright/test";

export default class EditorPage {
  page: Page;

  websiteTabLabel: Locator;
  websiteTabPanel: Locator;
  websiteFrame: Locator;
  websiteDocument: FrameLocator;
  newPageButton: Locator;
  pageEditForm: Locator;

  // Content Editor Toolbar (rendered inside the content iframe)
  textStyleButton: Locator;
  statusIcon: Locator;

  constructor(page: Page) {
    this.page = page;

    this.websiteTabLabel = page
      .locator('[data-part="group"]')
      .filter({ hasText: "Website" })
      .locator('[data-part="label"]');
    this.websiteTabPanel = page
      .locator('[data-part="group"]')
      .filter({ hasText: "Website" });
    this.websiteFrame = page.locator("#content-view");
    this.websiteDocument = page.frameLocator("#content-view");
    this.statusIcon = page.getByRole("status");
    this.textStyleButton = this.websiteDocument.getByRole("button", {
      name: "Text style",
    });
    this.newPageButton = page.getByRole("button", { name: "New Page" });
    this.pageEditForm = page.getByRole("form", { name: "Edit Page" });
  }

  async openPage(url: string): Promise<void> {
    const loadPromise = this.page.waitForEvent("framenavigated", (frame) =>
      frame.url().includes(url),
    );
    await this.websiteFrame.evaluate(
      (e, url: string) => e.setAttribute("src", url),
      url,
    );
    await loadPromise;
  }

  async waitForSave(): Promise<void> {
    await expect(this.statusIcon.getByTitle("Saving...")).toBeVisible();
    await expect(this.statusIcon.getByTitle("Saved")).toBeVisible();
  }

  async selectTextStyle(label: string): Promise<void> {
    await this.textStyleButton.click();
    await this.websiteDocument
      .getByRole("menuitemradio", { name: label })
      .click();
  }
}

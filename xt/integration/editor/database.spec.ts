// XXX: This should be an e2e test and should NOT be mocking API requests...

import { test, expect } from "@playwright/test";
import DatabasePage from "../pages/DatabaseEditor";
import type { JSONSchema7 as JSONSchema } from "json-schema";

test.describe("database editor", () => {
  const databaseSchema: { [key: string]: JSONSchema } = {
    blocks: { type: "object", properties: {} },
    pages: { type: "object", properties: {} },
    situs: { type: "object", properties: {} },
  };
  const databaseData: { [key: string]: Array<any> } = {
    blocks: [],
    pages: [],
    situs: [],
  };

  test.beforeEach(async ({ page }) => {
    for (const key of Object.keys(databaseData)) {
      databaseData[key] = [];
    }

    await page.route("*/**/api", async (route) => {
      const json = databaseSchema;
      await route.fulfill({ json });
    });
    await page.route("*/**/api/*", async (route, request) => {
      const url = new URL(request.url());
      const pathParts = url.pathname.split("/");
      const [schemaName, ...idParts] = pathParts.slice(
        pathParts.indexOf("api") + 1,
      );
      if (request.method() == "GET") {
        const json = databaseData[schemaName];
        if (idParts.length) {
          // XXX: Get a single item
        } else {
          // TODO: Filters
          // TODO: Pagination
          await route.fulfill({ json: { items: json } });
        }
      } else if (request.method() == "POST" || request.method() == "PUT") {
        // XXX: Create or update an item
      } else if (request.method() == "DELETE") {
        // XXX: Delete an item
      }
    });
    await page.goto("/yancy");
  });

  test.describe("database list", () => {
    test("lists all databases", async ({ page }) => {
      const editor = new DatabasePage(page);
      const databaseItems = editor.databaseTabPanel.getByRole("link");
      await expect(databaseItems).toHaveCount(
        Object.keys(databaseSchema).length,
      );
      for (const [i, text] of Object.keys(databaseSchema).sort().entries()) {
        await expect(databaseItems.nth(i)).toContainText(text, {
          ignoreCase: true,
        });
      }
    });
  });

  test.describe("shows data", () => {
    test("lists some data", async ({ page }) => {
      databaseSchema["situs"] = {
        type: "object",
        properties: {
          situs_id: { type: "number", readOnly: true },
          name: { type: "string" },
          street_number: { type: "number", format: "integer" },
          street_dir: { type: "string", enum: ["", "N", "E", "S", "W"] },
          street_name: { type: "string" },
          street_type: { type: "string", enum: ["ST", "AVE", "BLVD"] },
          jurisdiction: { type: "string" },
          legal_description: { type: "string", format: "textarea" },
        },
      };
      databaseData["situs"] = [
        {
          situs_id: 1,
          name: "index",
          street_number: 123,
          street_dir: "N",
          street_name: "MAIN",
          street_type: "ST",
          jurisdiction: "City of Oshkosh",
        },
      ];

      const editor = new DatabasePage(page);
      await editor.openTable("situs");
      const table = editor.tableFor("situs");

      const schemaColumns = Object.keys(
        databaseSchema["situs"].properties || {},
      );
      const columnHeadings = table.locator("thead th");
      await expect(columnHeadings).toHaveCount(schemaColumns.length + 1);
      const headingTexts = await columnHeadings.allTextContents();
      for (const text of schemaColumns) {
        expect(headingTexts).toContainEqual(expect.stringContaining(text));
      }

      const tableRows = table.locator("tbody tr");
      await expect(tableRows).toHaveCount(databaseData["situs"].length);
      for (const [i, dataRow] of databaseData["situs"].entries()) {
        const tableRow = tableRows.nth(i);

        const editButton = tableRow.getByRole("button", { name: "Edit" });
        expect(editButton).toBeEnabled();

        const tableFields = tableRow.locator("td");
        const cellTexts = await tableFields.allTextContents();
        for (const col of schemaColumns) {
          if (dataRow[col]) {
            expect(cellTexts).toContainEqual(
              expect.stringContaining(dataRow[col].toString()),
            );
          }
        }
      }
    });
  });

  test.describe("edits data", () => {
    test("opens the add form from a direct URL", async ({ page }) => {
      databaseSchema["situs"] = {
        type: "object",
        properties: { name: { type: "string" } },
      };
      await page.goto("/yancy/database/situs/new");
      const editor = new DatabasePage(page);
      await expect(editor.itemEditForm).toBeVisible();
      await test.step("reload the form", async () => {
        await page.reload({ waitUntil: "domcontentloaded", timeout: 5000 });
        await expect(
          editor.itemEditForm.getByRole("textbox", { name: "name" }),
        ).toBeVisible();
      });
      await test.step("cancel the form", async () => {
        await editor.itemEditForm.getByRole("button", { name: "Cancel" }).click();
      });
      await expect(page).toHaveURL(/\/yancy\/database\/situs$/);
      await expect(editor.editor).toContainText("situs");
    });

    test("opens a new item from a shortcut and follows browser history", async ({ page }) => {
      databaseSchema["situs"] = {
        type: "object",
        properties: { name: { type: "string" } },
      };
      await page.route("**/yancy/", async (route) => {
        const response = await route.fetch();
        const shortcuts = JSON.stringify([
          { label: "New situs", url: "/yancy/database/situs/new" },
        ]).replaceAll('"', "&quot;");
        const body = (await response.text()).replace(
          /data-shortcuts="[^"]*"/,
          `data-shortcuts="${shortcuts}"`,
        );
        await route.fulfill({ response, body });
      });
      await page.goto("/yancy/");
      const editor = new DatabasePage(page);
      await page.getByRole("link", { name: "New situs" }).click();
      await expect(page).toHaveURL(/\/yancy\/database\/situs\/new$/);
      await expect(editor.itemEditForm).toBeVisible();
      await page.goBack();
      await expect(editor.itemEditForm).not.toBeVisible();
      await page.goForward();
      await expect(editor.itemEditForm.getByRole("textbox", { name: "name" })).toBeVisible();
      await editor.itemEditForm.getByRole("textbox", { name: "name" }).focus();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/yancy\/database\/situs$/);
    });

    test("saves a new item and returns to its schema", async ({ page }) => {
      databaseSchema["situs"] = {
        type: "object",
        "x-id-field": "situs_id",
        properties: {
          situs_id: { type: "number", readOnly: true },
          name: { type: "string" },
        },
      } as JSONSchema;
      let posted: unknown;
      await page.route("**/yancy/api/situs", async (route, request) => {
        if (request.method() === "POST") {
          posted = request.postDataJSON();
          await route.fulfill({ json: { situs_id: 1 } });
        } else {
          await route.fallback();
        }
      });
      await page.goto("/yancy/database/situs/new");
      const editor = new DatabasePage(page);
      await editor.itemEditForm.getByRole("textbox", { name: "name" }).fill("Example");
      await editor.itemEditForm.getByRole("button", { name: "Save" }).click();
      await expect(page).toHaveURL(/\/yancy\/database\/situs$/);
      expect(posted).toEqual({ name: "Example" });
      await expect(editor.itemEditForm).not.toBeVisible();
    });

    test("shows form to add new data", async ({ page }) => {
      const editor = new DatabasePage(page);
      await editor.openTable("situs");
      await editor.addButton.click();

      const form = editor.itemEditForm;
      await expect(page).toHaveURL(/\/yancy\/database\/situs\/new$/);
      await expect(form).toBeVisible();
      const dialog = page.getByRole("dialog", { name: "Edit Item" });
      await expect(dialog).toBeVisible();
      await expect(dialog).not.toHaveCSS("opacity", "0");
      await expect(form.getByRole("button", { name: "Save" })).toBeVisible();
      await expect(form.getByRole("button", { name: "Cancel" })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/yancy\/database\/situs$/);
      await expect(form).not.toBeVisible();
      await page.goForward();
      await expect(form).toBeVisible();
    });

    test("shows form to edit existing data", async ({ page }) => {
      databaseData["situs"] = [
        {
          situs_id: 1,
          name: "index",
          street_number: 123,
          street_dir: "N",
          street_name: "MAIN",
          street_type: "ST",
          jurisdiction: "City of Oshkosh",
        },
      ];

      const editor = new DatabasePage(page);
      await editor.openTable("situs");
      const table = editor.tableFor("situs");
      const tableRow = table.locator("tbody tr").first();
      await tableRow.getByRole("button", { name: "Edit" }).click();

      const form = editor.itemEditForm;
      await expect(form).toBeVisible();
      await expect(form.getByRole("button", { name: "Save" })).toBeVisible();
      await expect(form.getByRole("button", { name: "Cancel" })).toBeVisible();
    });
  });
});

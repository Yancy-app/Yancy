import type { Page } from "./types";

type YancyList<T> = {
  items: T[];
  offset: number;
  total: number;
  label_field?: string | null;
};
type Item = Record<string, unknown>;
export type PreviewItem = { path: string; label: string };

/**
 * Get the schema name attached to a page.
 *
 * App routes store the schema in the page `params` JSON; database pages may
 * have it in a `schema` column.
 */
export function pageSchema(page: Page): string | undefined {
  try {
    const params = typeof page.params === "string" ? JSON.parse(page.params) : page.params;
    const schema = page.schema || params?.schema;
    return typeof schema === "string" && schema ? schema : undefined;
  } catch {
    return undefined;
  }
}

function matchesPattern(page: Page, path: string): boolean {
  const pattern = page.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:\w+/g, "[^/]+");
  return new RegExp(`^${pattern}$`).test(path);
}

function placeholderKeys(page: Page): string[] {
  const seen = new Set<string>();
  return [...page.pattern.matchAll(/:(\w+)/g)]
    .map((match) => match[1])
    .filter((key) => {
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

async function loadPaths(
  base: string,
  page: Page,
  signal?: AbortSignal,
  search?: string,
  values?: Record<string, string>,
): Promise<PreviewItem[]> {
  if (!pageSchema(page)) throw new Error("No schema attached");
  const url = new URL(base + "/api-preview/" + encodeURIComponent(page.page_id), location.origin);
  if (search) url.searchParams.set("search", search);
  if (values) url.searchParams.set("values", JSON.stringify(values));
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Could not load items");
  const list = await response.json() as YancyList<Item>;
  if (!Array.isArray(list.items)) throw new Error("Invalid item list");
  const items = list.items;
  if (!items.length && search === undefined && !values) throw new Error("No items found");
  const keys = placeholderKeys(page);
  const paths = new Map<string, PreviewItem>();
  for (const item of items) {
    if (!keys.every((key) => item[key] != null && typeof item[key] !== "object" && String(item[key]) !== "")) continue;
    const path = page.pattern.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(String(item[key])));
    const value = list.label_field ? item[list.label_field] : undefined;
    const label = value != null && typeof value !== "object" && String(value) !== "" ? String(value) : path;
    if (!paths.has(path)) paths.set(path, { path, label });
  }
  if (!paths.size && items.length && search === undefined && !values) {
    throw new Error("No items have the required fields");
  }
  return [...paths.values()];
}

/**
 * Preview items for the current placeholder route.
 *
 * Owns the item list, the debounced search, and the in-flight request state so
 * the editor component only handles navigation.
 */
export class PreviewItems {
  items = $state<PreviewItem[]>([]);
  private labels = $state<Record<string, string>>({});
  page = $state<Page | undefined>();
  loading = $state(false);
  error = $state("");

  private base: string;
  private searchRequest?: AbortController;
  private searchTimer?: ReturnType<typeof setTimeout>;
  private searchGeneration = 0;
  private restoreGeneration = 0;

  constructor(base: string) {
    this.base = base;
  }

  get available(): boolean {
    return this.page !== undefined;
  }

  hasLabel(path: string): boolean {
    return Object.hasOwn(this.labels, path);
  }

  labelFor(path: string): string {
    return this.labels[path] ?? path;
  }

  private remember(items: PreviewItem[]): void {
    for (const item of items) this.labels[item.path] = item.label;
  }

  /** True when the current page matches the given path. */
  matches(path: string): boolean {
    return !!this.page && matchesPattern(this.page, path);
  }

  /** Forget the current page and its items. */
  reset(): void {
    this.restoreGeneration++;
    this.cancelSearch();
    this.page = undefined;
    this.items = [];
    this.labels = {};
  }

  /** Open a placeholder page and load its first 10 items. */
  async open(page: Page, signal?: AbortSignal): Promise<string[]> {
    const items = await loadPaths(this.base, page, signal);
    this.restoreGeneration++;
    this.cancelSearch();
    this.page = page;
    this.labels = {};
    this.remember(items);
    this.items = items;
    return items.map((item) => item.path);
  }

  /** Search preview items. Debounced; older searches are ignored. */
  search(text: string): void {
    this.cancelSearch();
    const page = this.page;
    if (!page) return;
    const generation = this.searchGeneration;
    const request = this.searchRequest = new AbortController();
    this.loading = true;
    this.items = [];
    this.searchTimer = setTimeout(async () => {
      try {
        const items = await loadPaths(this.base, page, request.signal, text);
        if (generation === this.searchGeneration) {
          this.remember(items);
          this.items = items;
        }
      } catch (error) {
        if (generation === this.searchGeneration) {
          console.error("Could not search preview items", error);
          this.error = "Could not load preview items. Try again.";
        }
      } finally {
        if (generation === this.searchGeneration) this.loading = false;
      }
    }, 200);
  }

  /**
   * Load the picker for one exact item, even when it is not in the first 10.
   * `isCurrent` lets the caller stop a restore that navigation made stale.
   */
  async restore(path: string, pages: Page[], isCurrent: () => boolean): Promise<void> {
    const restoreGeneration = ++this.restoreGeneration;
    if (pages.some((page) => page.pattern === path && !/:\w+/.test(page.pattern))) return;
    const activePage = this.page && this.matches(path) ? this.page : undefined;
    for (const page of activePage ? [activePage] : pages) {
      if (!pageSchema(page) || !/:\w+/.test(page.pattern)) continue;
      const pattern = page.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:\w+/g, "([^/]+)");
      const match = new RegExp(`^${pattern}$`).exec(path);
      if (!match) continue;
      const values: Record<string, string> = {};
      let valid = true;
      for (const [index, key] of placeholderKeys(page).entries()) {
        const value = decodeURIComponent(match[index + 1]);
        if (key in values && values[key] !== value) valid = false;
        values[key] = value;
      }
      if (!valid) continue;
      try {
        const items = await loadPaths(this.base, page, undefined, undefined, values);
        if (restoreGeneration !== this.restoreGeneration || !isCurrent()) return;
        if (items.some((item) => item.path === path)) {
          this.remember(items);
          if (!activePage) {
            this.page = page;
            this.items = items;
          }
          return;
        }
      } catch (error) {
        console.error("Could not load preview items", error);
      }
    }
  }

  private cancelSearch(): void {
    this.searchGeneration++;
    this.searchRequest?.abort();
    clearTimeout(this.searchTimer);
    this.loading = false;
    this.error = "";
  }
}

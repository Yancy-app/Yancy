<script lang="ts">
  import ContentEditor from "./content-editor.svelte";
  import DatabaseEditor from "./database-editor.svelte";
  import { onMount, tick } from "svelte";
  import type { YancySchema, YancyListQuery } from "./types";
  import { Navigation } from "@skeletonlabs/skeleton-svelte";
  import "./app.css";
  import { PlusIcon, FileIcon, TableIcon } from "@lucide/svelte";
  import EditPageDialog from "./edit-page-dialog.svelte";
  import type { Page } from "./types.d.ts";
  import { PreviewItems } from "./preview-items.svelte";

  type tabName = "website" | "database";
  const originalTitle: string = "Yancy";
  let base: string = window.Yancy.base ?? "";
  const shortcuts: { label: string; url: string }[] = JSON.parse(
    document.getElementById("app")?.dataset.shortcuts ?? "[]",
  );

  function shortcutHref(url: string): string {
    const destination = new URL(location.origin + url);
    const path = destination.pathname + destination.search + destination.hash;
    if (
      path === base ||
      path.startsWith(base + "/database/") ||
      path.startsWith(base + "/website/")
    ) {
      return path;
    }
    return base + "/website" + path;
  }

  function previewHref(path: string): string {
    return path.startsWith("//") ? location.origin + path : path;
  }

  function queryString(query: YancyListQuery): string {
    const params = new URLSearchParams(
      Object.entries(query).map(([key, value]) => [key, String(value)]),
    ).toString();
    return params ? "?" + params : "";
  }
  function tabFromUrl(url: string): [tabName, string[], YancyListQuery, string] {
    const parsed = new URL(url, location.origin);
    const path = parsed.pathname.slice(base.length) + parsed.search + parsed.hash;
    const [rest, query, suffix] = splitPath(path);
    const tab = rest.shift();
    return [tab as "website" | "database", rest, query, suffix];
  }

  function splitPath(path: string): [string[], YancyListQuery, string] {
    const url = new URL(location.origin + (path.startsWith("/") ? path : "/" + path));
    const rest = url.pathname.replace(/^\//, "").split("/");
    const query = Object.fromEntries(Array.from(url.searchParams.entries()).reverse());
    return [rest, query, url.search + url.hash];
  }

  const [locationTab, locationRest, locationQuery, locationSuffix] = tabFromUrl(
    location.toString(),
  );
  history.replaceState(
    { tab: locationTab, rest: locationRest, query: locationQuery, suffix: locationSuffix, yancyIndex: 0 },
    "",
  );

  const initialTab: tabName = "website";
  let currentTab: tabName = $state(locationTab || initialTab);
  let currentHref: string = $state("/");
  let currentSchema = $state(locationTab === "database" ? locationRest[0] : "");
  let creatingItem = $state(
    locationTab === "database" && locationRest.length === 2 && locationRest[1] === "new",
  );
  let currentWebsitePath: string = $state(
    locationTab === "website" ? "/" + locationRest.join("/") : "/",
  );
  const initialPlaceholder = locationTab === "website" && /:\w+/.test(locationRest.join("/"));
  let initialPreviewPending = $state(initialPlaceholder);
  let initialPreviewSrc = $state("/");
  let contentEditor: ContentEditor | undefined = $state();
  const preview = new PreviewItems(base);
  let navigationError = $state("");
  let currentQuery: YancyListQuery = $state(locationQuery);
  let historyIndex = 0;
  let currentHistoryState = history.state;
  let currentHistoryUrl = location.href;
  let restoringHistory = false;
  let navigationGeneration = 0;
  let pendingRelease: (() => void) | undefined;
  let pendingRequest: AbortController | undefined;

  function cancelPendingNavigation() {
    pendingRequest?.abort();
    pendingRequest = undefined;
    pendingRelease?.();
    pendingRelease = undefined;
  }

  async function acquireWebsiteNavigation(): Promise<(() => void) | null> {
    if (currentTab !== "website" || !contentEditor) return () => {};
    return await contentEditor.acquireNavigation();
  }

  window.addEventListener("popstate", (e: PopStateEvent) => {
    if (restoringHistory) {
      restoringHistory = false;
      return;
    }
    const state = e.state as {
      tab?: tabName;
      rest?: string[];
      query?: YancyListQuery;
      suffix?: string;
      yancyIndex?: number;
    } | null;
    const generation = ++navigationGeneration;
    cancelPendingNavigation();
    void (async () => {
      const release = await acquireWebsiteNavigation();
      if (generation !== navigationGeneration) {
        release?.();
        return;
      }
      if (!release) {
        if (typeof state?.yancyIndex === "number" && state.yancyIndex !== historyIndex) {
          restoringHistory = true;
          history.go(historyIndex - state.yancyIndex);
        } else {
          history.pushState(currentHistoryState, "", currentHistoryUrl);
        }
        return;
      }
      if (!state || !state.rest || !state.query) {
        release();
        return;
      }
      historyIndex = state.yancyIndex ?? historyIndex;
      currentHistoryState = state;
      currentHistoryUrl = location.href;
      showTab(state.tab || initialTab, state.rest, state.query, state.suffix);
    })();
  });

  document.addEventListener("click", (e: PointerEvent) => {
    let el = e.target;
    if (!el || !(el instanceof Element)) {
      return;
    }
    if (!(el instanceof HTMLAnchorElement)) {
      el = el.closest("a[href]");
      if (!el || !(el instanceof HTMLAnchorElement)) {
        return;
      }
    }
    if (
      el.href &&
      (el.href.startsWith(base) || el.href.startsWith(location.origin + base))
    ) {
      // Internal navigation, hijack it!
      const [tab, rest, query, suffix] = tabFromUrl(el.href);
      if (tab === "website" || tab === "database") {
        navigateTab(tab, rest, query, suffix);
        e.stopPropagation();
        e.preventDefault();
      }
    }
  });

  function showTab(tab: tabName, rest: string[], query: YancyListQuery, suffix = queryString(query)) {
    if (initialPreviewPending) {
      initialPreviewSrc = tab === "website" ? previewHref("/" + rest.join("/") + suffix) : "/";
      initialPreviewPending = false;
    }
    currentTab = tab;
    if (tab !== "website" || !preview.matches("/" + rest.join("/"))) {
      preview.reset();
    }
    if (tab === "database") {
      currentSchema = rest[0];
      creatingItem = rest.length === 2 && rest[1] === "new";
      currentQuery = query;
    } else if (tab === "website") {
      currentWebsitePath = "/" + rest.join("/");
      console.log("contentEditor", currentWebsitePath);
      if (!preview.hasLabel(currentWebsitePath)) restorePreview(currentWebsitePath);

      // Need to wait for the contentEditor iframe to be rendered, then
      // we can navigate it.
      tick().then(() =>
        contentEditor?.navigate(previewHref(currentWebsitePath + suffix)),
      );
    }
  }

  function tabHref(
    tab: tabName,
    rest: string[],
    query: YancyListQuery,
    suffix = queryString(query),
  ): string {
    // Mess with history
    let stateHref = [tab, ...rest].join("/");
    stateHref += suffix;
    if (stateHref === `${initialTab}/`) {
      stateHref = "";
    }
    stateHref = location.origin + [base, stateHref].join("/");
    return stateHref;
  }

  async function navigateTab(tab: tabName, rest: string[], query: YancyListQuery, suffix = queryString(query), replace = false) {
    const stateHref = tabHref(tab, rest, query, suffix);
    if (tab === currentTab && stateHref === currentHref) {
      return;
    }
    const generation = ++navigationGeneration;
    cancelPendingNavigation();
    const release = await acquireWebsiteNavigation();
    if (!release) return;
    if (generation !== navigationGeneration) {
      release();
      return;
    }
    pendingRelease = release;
    const request = pendingRequest = new AbortController();
    navigationError = "";
    if (tab === "website") {
      const path = "/" + rest.join("/");
      if (/:\w+/.test(path) && !pages.some((page) => page.pattern === path)) {
        await pagesReady;
        if (generation !== navigationGeneration) return;
        if (pagesLoadFailed) {
          navigationError = "Could not load pages.";
          cancelPendingNavigation();
          return;
        }
      }
      const page = pages.find((page) => page.pattern === path);
      if (/:[\w]+/.test(path) && (page || initialPreviewPending)) {
        try {
          if (!page) throw new Error("No schema attached");
          const paths = await preview.open(page, request.signal);
          if (generation !== navigationGeneration) {
            release();
            return;
          }
          rest = paths[0].slice(1).split("/");
        } catch (error) {
          if (generation === navigationGeneration) {
            console.error("Could not open page", error);
            navigationError = error instanceof Error && error.message === "No items found"
              ? "No items found for this page."
              : "Could not load items for this page. Check its schema and try again.";
            initialPreviewPending = false;
          }
          if (generation === navigationGeneration) cancelPendingNavigation();
          return;
        }
      }
    }
    pendingRequest = undefined;
    pendingRelease = undefined;
    showTab(tab, rest, query, suffix);

    console.log("navigateTab", { tab, rest, query }, stateHref);
    currentHistoryState = { tab, rest, query: { ...query }, suffix, yancyIndex: replace ? historyIndex : ++historyIndex };
    if (replace) history.replaceState(currentHistoryState, "", tabHref(tab, rest, query, suffix));
    else history.pushState(currentHistoryState, "", tabHref(tab, rest, query, suffix));
    currentHistoryUrl = location.href;
    document.title = rest.join("/") + " " + tab + " " + originalTitle;
  }

  type YancyList<T> = {
    items: T[];
    offset: number;
    total: number;
  };
  let pages: Page[] = $state([]);
  let pagesReady: Promise<void> | undefined;
  let pagesLoadFailed = false;
  let pageRefreshGeneration = 0;

  function restorePreview(path: string) {
    void preview.restore(path, pages, () => currentTab === "website" && currentWebsitePath === path);
  }

  async function loadAllItems<T>(path: string, signal?: AbortSignal): Promise<T[]> {
    const items: T[] = [];
    let total = 1;
    while (items.length < total) {
      const url = new URL(path, location.origin);
      url.searchParams.set("$offset", String(items.length));
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error("Could not load list");
      const list = await response.json() as YancyList<T>;
      if (!Array.isArray(list.items) || !Number.isFinite(list.total) || list.total < 0 ||
          (!list.items.length && items.length < list.total)) throw new Error("Invalid item list");
      items.push(...list.items);
      total = list.total;
    }
    return items;
  }

  async function refreshPages() {
    const refreshGeneration = ++pageRefreshGeneration;
    const generation = navigationGeneration;
    let list: Page[];
    try {
      list = await loadAllItems<Page>(base + "/api/pages");
    } catch (error) {
      if (refreshGeneration !== pageRefreshGeneration) return;
      console.error("Could not load pages", error);
      pagesLoadFailed = true;
      if (generation === navigationGeneration) {
        navigationError = "Could not load pages.";
        initialPreviewPending = false;
      }
      return;
    }
    if (refreshGeneration !== pageRefreshGeneration) return;
    pagesLoadFailed = false;
    pages = list.sort((a, b) =>
      a.pattern < b.pattern ? -1 : a.pattern === b.pattern ? 0 : 1,
    );
    if (initialPreviewPending && generation === navigationGeneration) {
      const initialPath = "/" + locationRest.join("/");
      if (pages.some((page) => page.pattern === initialPath)) {
        await navigateTab("website", locationRest, locationQuery, locationSuffix, true);
      } else {
        initialPreviewSrc = previewHref(initialPath + locationSuffix);
        initialPreviewPending = false;
      }
    } else if (currentTab === "website" && !preview.items.length) {
      restorePreview(currentWebsitePath);
    }
  }
  onMount(() => { pagesReady = refreshPages(); });

  let databaseSchema: Array<[string, YancySchema]> = $state([]);
  onMount(async () => {
    const res = await fetch(base + "/api");
    const apiSchema = (await res.json()) as { [key: string]: any };
    databaseSchema = Object.entries(apiSchema).filter(
      ([k, v]) => !v["x-hidden"],
    );
    databaseSchema = databaseSchema.sort((a, b) => {
      const aTitle = a[1].title?.toLowerCase() || a[0];
      const bTitle = b[1].title?.toLowerCase() || b[0];
      return aTitle > bTitle ? 1 : aTitle < bTitle ? -1 : 0;
    });
    if (!currentSchema && databaseSchema.length > 0) {
      currentSchema = databaseSchema[0][0];
    }
  });

  function databaseChanged(schema: string, row: { [key: string]: any }) {
    // If the "pages" changed, refresh the page list
    if (schema === "pages") {
      refreshPages();
    }
  }

  function websiteChanged(newLocation: string) {
    console.log(
      "updating history for new location",
      newLocation,
      window.location.toString(),
    );
    const tab = "website";
    const [rest, query, suffix] = splitPath(newLocation);
    currentWebsitePath = "/" + rest.join("/");
    if (!preview.matches(currentWebsitePath)) preview.reset();
    if (!preview.hasLabel(currentWebsitePath)) restorePreview(currentWebsitePath);
    const stateHref = tabHref(tab, rest, query, suffix);
    if (!window.location.toString().endsWith(stateHref)) {
      currentHistoryState = { tab, rest, query, suffix, yancyIndex: historyIndex };
      history.replaceState(currentHistoryState, "", stateHref);
      currentHistoryUrl = location.href;
    }
  }

  let showPageDialog = $state(false);
  let newPage: Partial<Page> | undefined = $state();
  function showNewPageDialog() {
    newPage = undefined;
    showPageDialog = true;
  }
  function pageNotFound(path: string) {
    newPage = { pattern: path };
    showPageDialog = true;
  }
  async function savePage(page: Page) {
    const generation = navigationGeneration;
    closePageDialog();
    pagesReady = refreshPages();
    await pagesReady;
    if (page.pattern && generation === navigationGeneration) {
      navigateTab(
        "website",
        page.pattern.replace(/^\//, "").split("/"),
        {},
      );
    }
  }
  function closePageDialog() {
    showPageDialog = false;
    newPage = undefined;
  }
</script>

<div class="yancy-editor">
  <aside>
    <Navigation layout="sidebar" class="h-full">
      <Navigation.Content>
        {#if shortcuts.length > 0}
          <Navigation.Group>
            <Navigation.Label>Shortcuts</Navigation.Label>
            <Navigation.Menu>
              {#each shortcuts as shortcut (shortcut)}
                <Navigation.TriggerAnchor href={shortcutHref(shortcut.url)}>
                  <Navigation.TriggerText>{shortcut.label}</Navigation.TriggerText>
                </Navigation.TriggerAnchor>
              {/each}
            </Navigation.Menu>
          </Navigation.Group>
        {/if}
        <Navigation.Group>
          <Navigation.Label>Website</Navigation.Label>
          <Navigation.Menu>
            {#each pages as page (page.page_id)}
              {@const active =
                currentTab === "website" && currentWebsitePath === page.pattern}
              <Navigation.TriggerAnchor
                href={base + "/website" + page.pattern}
                class={active ? "preset-filled-primary-500" : ""}
              >
                <FileIcon class="size-4" />
                <span>{page.name}</span>
                <Navigation.TriggerText>{page.pattern}</Navigation.TriggerText>
              </Navigation.TriggerAnchor>
            {/each}
          </Navigation.Menu>
          <button
            type="button"
            class="btn preset-tonal-brand"
            onclick={showNewPageDialog}
          >
            <PlusIcon /> New Page
          </button>
        </Navigation.Group>

        <Navigation.Group>
          <Navigation.Label>Database</Navigation.Label>
          <Navigation.Menu>
            {#each databaseSchema as [schemaName, schema] (schemaName)}
              {@const active =
                currentTab === "database" && currentSchema === schemaName}
              <Navigation.TriggerAnchor
                href={base + "/database/" + schemaName}
                class={active ? "preset-filled-primary-500" : ""}
              >
                <TableIcon class="size-4" />
                <Navigation.TriggerText
                  >{schema.title || schemaName}</Navigation.TriggerText
                >
              </Navigation.TriggerAnchor>
            {/each}
          </Navigation.Menu>
        </Navigation.Group>
      </Navigation.Content>
    </Navigation>
  </aside>
  <main>
    <div class="main-container">
      {#if navigationError}<p role="alert">{navigationError}</p>{/if}
      {#if currentTab == "website" && !initialPreviewPending}
        <ContentEditor
          bind:this={contentEditor}
          src={initialPlaceholder
            ? initialPreviewSrc
            : locationTab === "website"
              ? previewHref("/" + locationRest.join("/") + locationSuffix)
              : "/"}
          storage={base + "/storage"}
          api={base + "/api/blocks"}
          onNavigate={websiteChanged}
          onPageNotFound={pageNotFound}
          previewItems={preview.items}
          previewAvailable={preview.available}
          previewLabel={preview.labelFor(currentWebsitePath)}

          previewLoading={preview.loading}
          previewError={preview.error}
          previewItem={currentWebsitePath}
          onSearchItems={(text) => preview.search(text)}
          onSelectItem={(path) => {
            const [rest, query, suffix] = splitPath(path + location.search + location.hash);
            void navigateTab("website", rest, query, suffix);
          }}
        ></ContentEditor>
      {:else if currentTab == "database"}
        <DatabaseEditor
          src={base}
          schema={currentSchema}
          query={currentQuery}
          create={creatingItem}
          oncreate={() =>
            navigateTab("database", [currentSchema, "new"], currentQuery)}
          onclose={() => navigateTab("database", [currentSchema], currentQuery)}
          onchange={databaseChanged}
        ></DatabaseEditor>
      {/if}
    </div>
  </main>
  <EditPageDialog
    src={base}
    onsave={savePage}
    oncancel={closePageDialog}
    open={showPageDialog}
    page={newPage}
  />
</div>

<style>
  :global(html, body, #app) {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .yancy-editor {
    display: flex;
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .yancy-editor > aside {
    flex: 0 0 auto;
    height: 100%;
    overflow: hidden;
  }
  .yancy-editor > main {
    flex: 1 1 0%;
    overflow: hidden;
  }
  .main-container {
    width: 100%;
    height: 100%;
    overflow: scroll;
  }
</style>

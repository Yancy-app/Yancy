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
  let contentEditor: ContentEditor | undefined = $state();
  let currentQuery: YancyListQuery = $state(locationQuery);
  let historyIndex = 0;
  let currentHistoryState = history.state;
  let currentHistoryUrl = location.href;
  let restoringHistory = false;
  let navigationGeneration = 0;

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
    currentTab = tab;
    if (tab === "database") {
      currentSchema = rest[0];
      creatingItem = rest.length === 2 && rest[1] === "new";
      currentQuery = query;
    } else if (tab === "website") {
      currentWebsitePath = "/" + rest.join("/");
      console.log("contentEditor", currentWebsitePath);

      // If there are any placeholders in the URL, fill them
      // in from the Page's schema.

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

  async function navigateTab(tab: tabName, rest: string[], query: YancyListQuery, suffix = queryString(query)) {
    const stateHref = tabHref(tab, rest, query, suffix);
    if (tab === currentTab && stateHref === currentHref) {
      return;
    }
    const generation = ++navigationGeneration;
    const release = await acquireWebsiteNavigation();
    if (!release) return;
    if (generation !== navigationGeneration) {
      release();
      return;
    }
    showTab(tab, rest, query, suffix);

    console.log("navigateTab", { tab, rest, query }, stateHref);
    currentHistoryState = { tab, rest, query: { ...query }, suffix, yancyIndex: ++historyIndex };
    history.pushState(currentHistoryState, "", stateHref);
    currentHistoryUrl = location.href;
    document.title = rest.join("/") + " " + tab + " " + originalTitle;
  }

  type YancyList<T> = {
    items: T[];
    offset: number;
    total: number;
  };

  let pages: Page[] = $state([]);
  async function refreshPages() {
    const res = await fetch(base + "/api/pages");
    const list = (await res.json()) as YancyList<Page>;
    pages = list.items.sort((a, b) =>
      a.pattern < b.pattern ? -1 : a.pattern === b.pattern ? 0 : 1,
    );
  }
  onMount(refreshPages);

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
  function savePage(page: Page) {
    refreshPages();
    closePageDialog();
    if (page.pattern) {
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
      {#if currentTab == "website"}
        <ContentEditor
          bind:this={contentEditor}
          src={locationTab === "website"
            ? previewHref("/" + locationRest.join("/") + locationSuffix)
            : "/"}
          storage={base + "/storage"}
          api={base + "/api/blocks"}
          onNavigate={websiteChanged}
          onPageNotFound={pageNotFound}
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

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
  function tabFromUrl(url: string): [tabName, string[], YancyListQuery] {
    const path = url.replace(location.origin, "").replace(base, "");
    const [rest, query] = splitPath(path);
    const tab = rest.shift();
    return [tab as "website" | "database", rest, query];
  }

  function splitPath(path: string): [string[], YancyListQuery] {
    path = path.replace(/^\//, "");
    const rest = path.split("/");
    let query: YancyListQuery = {};
    if (rest[rest.length - 1]?.includes("?")) {
      let queryString;
      [rest[rest.length - 1], queryString] = rest[rest.length - 1].split("?");
      query = Object.fromEntries(
        Array.from(new URLSearchParams(queryString).entries()).reverse(),
      );
    }
    return [rest, query];
  }

  const [locationTab, locationRest, locationQuery] = tabFromUrl(
    location.toString(),
  );
  history.replaceState(
    { tab: locationTab, rest: locationRest, query: locationQuery },
    "",
  );

  const initialTab: tabName = "website";
  let currentTab: tabName = $state(locationTab || initialTab);
  let currentHref: string = $state("/");
  let currentSchema = $state(locationTab === "database" ? locationRest[0] : "");
  let currentWebsitePath: string = $state(
    locationTab === "website" ? "/" + locationRest.join("/") : "/",
  );
  let contentEditor: ContentEditor | undefined = $state();
  let currentQuery: YancyListQuery = $state(locationQuery);

  window.addEventListener("popstate", (e: PopStateEvent) => {
    const { tab, rest, query } = e.state as {
      tab: tabName;
      rest: string[];
      query: YancyListQuery;
    };
    showTab(tab, rest, query);
    e.preventDefault();
    e.stopPropagation();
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
      const [tab, rest, query] = tabFromUrl(el.href);
      if (tab === "website" || tab === "database") {
        navigateTab(tab, rest, query);
        e.stopPropagation();
        e.preventDefault();
      }
    }
  });

  function showTab(tab: tabName, rest: string[], query: YancyListQuery) {
    currentTab = tab;
    if (tab === "database") {
      currentSchema = rest[0];
      currentQuery = query;
    } else if (tab === "website") {
      currentWebsitePath = "/" + rest.join("/");
      console.log("contentEditor", currentWebsitePath);

      // If there are any placeholders in the URL, fill them
      // in from the Page's schema.

      // Need to wait for the contentEditor iframe to be rendered, then
      // we can navigate it.
      tick().then(() => contentEditor?.navigate(currentWebsitePath));
    }
  }

  function tabHref(
    tab: tabName,
    rest: string[],
    query: YancyListQuery,
  ): string {
    // Mess with history
    let stateHref = [tab, ...rest].join("/");
    if (Object.keys(query).length > 0) {
      stateHref +=
        "?" +
        new URLSearchParams(
          Object.fromEntries(
            Object.entries(query).map((k, v) => [k, v.toString()]),
          ),
        ).toString();
    }
    if (stateHref === `${initialTab}/`) {
      stateHref = "";
    }
    stateHref = location.origin + [base, stateHref].join("/");
    return stateHref;
  }

  function navigateTab(tab: tabName, rest: string[], query: YancyListQuery) {
    const stateHref = tabHref(tab, rest, query);
    if (tab === currentTab && stateHref === currentHref) {
      return;
    }
    showTab(tab, rest, query);

    console.log("navigateTab", { tab, rest, query }, stateHref);
    history.pushState({ tab, rest, query }, "", stateHref);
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
    currentSchema = databaseSchema[0][0];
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
    const [rest, query] = splitPath(newLocation);
    currentWebsitePath = "/" + rest.join("/");
    const stateHref = tabHref(tab, rest, query);
    if (!window.location.toString().endsWith(stateHref)) {
      history.replaceState({ tab, rest, query }, "", stateHref);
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
          src="/"
          storage={base + "/storage"}
          onNavigate={websiteChanged}
          onPageNotFound={pageNotFound}
        ></ContentEditor>
      {:else if currentTab == "database"}
        <DatabaseEditor
          src={base}
          schema={currentSchema}
          query={currentQuery}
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

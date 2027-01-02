<script lang="ts">
  import type {
    YancyBlock,
    YancyInputMessage,
    YancyIframeMessage,
    YancyEditMessage,
    YancyReadyMessage,
    YancyNavigationStateMessage,
    YancyNavigationBlockedMessage,
  } from "./types";
  import { CheckIcon, ChevronDownIcon, ListTreeIcon, LoaderPinwheelIcon } from "@lucide/svelte";
  import { Combobox, Menu, Portal, useListCollection } from "@skeletonlabs/skeleton-svelte";
  import { untrack } from "svelte";
  import type { PreviewItem } from "./preview-items.svelte";

  let {
    src = "/",
    storage = "./storage",
    api = "/yancy/api/blocks",
    onNavigate = () => {},
    onPageNotFound = () => {},
    previewItems = [],
    previewAvailable,
    previewLabel = "",
    previewLoading = false,
    previewError = "",
    previewItem = "",
    onSearchItems = () => {},
    onSelectItem = () => {},
  }: {
    src: string;
    storage: string;
    api?: string;
    onNavigate: (newLocation: string) => void;
    onPageNotFound: (path: string) => void;
    previewItems?: PreviewItem[];
    previewAvailable?: boolean;
    previewLabel?: string;
    previewLoading?: boolean;
    previewError?: string;
    previewItem?: string;
    onSearchItems?: (search: string) => void;
    onSelectItem?: (path: string) => void;
  } = $props();
  let previewInput = $derived(previewLabel || previewItem);
  let previewCollection = $derived(useListCollection({
    items: previewItems,
    itemToString: (item: PreviewItem) => item.label,
    itemToValue: (item: PreviewItem) => item.path,
  }));

  type PendingSave = {
    block: YancyBlock;
    port: MessagePort;
    version: number;
    timer?: ReturnType<typeof setTimeout>;
    inFlight: boolean;
    error?: "retry" | "ambiguous";
  };

  let channel = new MessageChannel();
  let saveStatus = $state<"saved" | "saving" | "failed">("saved");
  let canRetry = $state(false);
  let ambiguousSave = $state(false);
  let ambiguousAreas = $state<string[]>([]);
  let pageTitle = $state("");
  let areas: YancyReadyMessage["areas"] = $state([]);
  const pending = new Map<string, PendingSave>();
  const knownIds = new Map<string, NonNullable<YancyBlock["block_id"]>>();
  let lastRevision = 0;
  let iframeReady = false;
  let navigationNotice = $state(false);
  let nextNavigationRequest = 0;
  const navigationChecks = new Map<number, (dirty: boolean) => void>();

  function updateSaveStatus() {
    const entries = [...pending.values()];
    canRetry = entries.some((entry) => entry.error === "retry");
    ambiguousAreas = entries.filter((entry) => entry.error === "ambiguous").map((entry) => entry.block.name);
    ambiguousSave = ambiguousAreas.length > 0;
    saveStatus = entries.some((entry) => entry.error)
      ? "failed"
      : entries.length ? "saving" : "saved";
    if (saveStatus === "saved") navigationNotice = false;
    channel.port1.postMessage({ name: "save_state", dirty: entries.length > 0, revision: lastRevision });
  }

  async function saveBlock(key: string, entry: PendingSave) {
    if (entry.inFlight || entry.error) return;
    entry.inFlight = true;
    const version = entry.version;
    const { block_id, ...block } = entry.block;
    const creating = !block_id;
    try {
      const response = await fetch(creating ? api : `${api}/${encodeURIComponent(block_id)}`, {
        method: creating ? "POST" : "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        redirect: "error",
        body: JSON.stringify(block),
      });
      if (!response.ok) {
        entry.error = creating && response.status !== 400 ? "ambiguous" : "retry";
      } else if (response.status !== 204 || creating) {
        const saved = await response.json() as YancyBlock;
        if (!saved.block_id || saved.name !== block.name || saved.path !== block.path ||
            saved.content !== block.content || (!creating && String(saved.block_id) !== String(block_id))) {
          throw new Error("Save response does not match the submitted block");
        }
        if (creating) {
          knownIds.set(key, saved.block_id);
          entry.block = { ...entry.block, block_id: saved.block_id };
          entry.port.postMessage({ name: "update", block: saved });
        }
      }
    } catch (error) {
      console.error("Could not save content", error);
      entry.error = creating ? "ambiguous" : "retry";
    }
    entry.inFlight = false;
    if (!entry.error) {
      if (entry.version === version) {
        pending.delete(key);
      } else if (!entry.timer) {
        void saveBlock(key, entry);
      }
    }
    updateSaveStatus();
  }

  function queueSave(input: YancyInputMessage) {
    const key = JSON.stringify([input.block.path, input.block.name]);
    let entry = pending.get(key);
    if (!entry) {
      entry = {
        block: { ...input.block, block_id: knownIds.get(key) ?? input.block.block_id },
        port: channel.port1, version: 0, inFlight: false,
      };
      pending.set(key, entry);
    } else {
      entry.block = { ...input.block, block_id: entry.block.block_id ?? input.block.block_id };
    }
    entry.version++;
    lastRevision = input.revision ?? lastRevision + 1;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    if (!entry.error) {
      const queued = entry;
      entry.timer = setTimeout(() => {
        queued.timer = undefined;
        void saveBlock(key, queued);
      }, 1000);
    }
    updateSaveStatus();
  }

  function retrySaves() {
    for (const [key, entry] of pending) {
      if (entry.error === "retry") {
        entry.error = undefined;
        void saveBlock(key, entry);
      }
    }
    updateSaveStatus();
  }

  const onmessage = (e: MessageEvent<YancyIframeMessage | YancyInputMessage | YancyNavigationStateMessage | YancyNavigationBlockedMessage>) => {
    console.debug("got message from iframe", e.data);
    if (e.data.name === "ready") {
      if (typeof e.data.version !== "undefined" && e.data.version < 0) {
        console.error("Yancy iframe version not supported by editor", {
          version: e.data.version,
        });
      }
      const ready = e.data as YancyReadyMessage;
      iframeReady = true;
      pageTitle = ready.title || "Untitled page";
      areas = ready.areas ?? [];
      console.debug("iframe reports location", e.data.location);
      onNavigate(e.data.location);

      console.debug("telling iframe to enable editing");
      channel.port1.postMessage({
        version: 0,
        name: "enable",
        storage,
        theme: document.documentElement.dataset.theme,
      });
    } else if (e.data.name === "not_found") {
      onPageNotFound(e.data.location);
    } else if (e.data.name === "input") {
      queueSave(e.data as YancyInputMessage);
    } else if (e.data.name === "navigation_state") {
      const state = e.data as YancyNavigationStateMessage;
      navigationChecks.get(state.requestId)?.(state.dirty);
    } else if (e.data.name === "navigation_blocked") {
      navigationNotice = true;
    } else if (e.data.name === "edit") {
      const editEvent = e.data as YancyEditMessage;
      // Editor is now active. Start your engines!
    }
  };

  const onload = (e: Event) => {
    console.debug("editor iframe loaded", e);
    pageTitle = "";
    areas = [];
    iframeReady = false;
    lastRevision = 0;
    for (const resolve of navigationChecks.values()) resolve(true);
    channel.port1.close();
    channel = new MessageChannel();
    channel.port1.onmessage = onmessage;
    // Initialize the editor interface by sending the page a MessagePort to use.
    // Only send it to the site origin, so pages the iframe navigated away to
    // can not get it.
    if (e.target instanceof HTMLIFrameElement && e.target.contentWindow) {
      const origin = new URL(e.target.src, window.location.href).origin;
      e.target.contentWindow.postMessage("Yancy.init", origin, [channel.port2]);
    }
  };

  function beforeUnload(event: BeforeUnloadEvent) {
    if (pending.size > 0) {
      event.preventDefault();
      event.returnValue = "";
    }
  }

  export async function acquireNavigation(): Promise<(() => void) | null> {
    if (pending.size > 0) {
      navigationNotice = true;
      return null;
    }
    if (!iframeReady) return () => {};
    const requestId = ++nextNavigationRequest;
    const port = channel.port1;
    const release = () => port.postMessage({ name: "cancel_navigation", requestId });
    const dirty = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => finish(true), 2000);
      function finish(value: boolean) {
        clearTimeout(timer);
        navigationChecks.delete(requestId);
        resolve(value);
      }
      navigationChecks.set(requestId, finish);
      port.postMessage({ name: "can_navigate", requestId });
    });
    if (dirty || pending.size > 0) {
      release();
      navigationNotice = true;
      return null;
    }
    return release;
  }

  export async function canNavigate(): Promise<boolean> {
    const release = await acquireNavigation();
    release?.();
    return !!release;
  }

  let currentSrc = $state(untrack(() => src));
  let iframeGeneration = $state(0);
  $effect(() => {
    const requested = src;
    if (untrack(() => currentSrc) === requested) return;
    void acquireNavigation().then((release) => {
      if (!release) return;
      if (src !== requested) release();
      else navigate(requested);
    });
  });

  export function navigate(url: string) {
    pageTitle = "";
    areas = [];
    iframeReady = false;
    currentSrc = url;
    iframeGeneration++;
  }
</script>

<svelte:window onbeforeunload={beforeUnload} />

<div class="editor-view">
  <nav class="editor-toolbar w-full flex items-center justify-between gap-2 p-1">
    <div>
      {#if pageTitle}
        <Menu>
          <Menu.Trigger class="btn preset-tonal" aria-label={`${pageTitle} page outline`}>
            <ListTreeIcon class="size-4" aria-hidden="true" />
            {pageTitle} <ChevronDownIcon class="size-4" />
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content>
                {#each areas as area (area.index)}
                  <Menu.Item
                    value={String(area.index)}
                    onclick={() => channel.port1.postMessage({ name: "focus_area", index: area.index })}
                  >
                    <Menu.ItemText>{area.name}</Menu.ItemText>
                  </Menu.Item>
                {/each}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu>
      {/if}
    </div>
    <div>
      {#if previewAvailable ?? previewItems.length > 0}
        <Combobox
          collection={previewCollection}
          value={[previewItem]}
          inputValue={previewInput}
          inputBehavior="autohighlight"
          onInputValueChange={(event) => {
            if (event.reason === "input-change") {
              previewInput = event.inputValue;
              onSearchItems(event.inputValue);
            }
          }}
          onOpenChange={(event) => {
            if (!event.open) previewInput = previewLabel || previewItem;
            else if (event.reason !== "input-change") onSearchItems("");
          }}
          onValueChange={(event) => {
            previewInput = previewLabel || previewItem;
            if (event.value[0] && event.value[0] !== previewItem) onSelectItem(event.value[0]);
          }}
        >
          <div class="flex items-center gap-2">
            <Combobox.Label>Preview item</Combobox.Label>
            <Combobox.Control>
              <Combobox.Input />
              <Combobox.Trigger />
            </Combobox.Control>
          </div>
          <Portal>
            <Combobox.Positioner>
              <Combobox.Content class="z-50" aria-busy={previewLoading}>
                {#each previewItems as item (item.path)}
                  <Combobox.Item {item}>
                    <Combobox.ItemText>{item.label}</Combobox.ItemText>
                    <Combobox.ItemIndicator />
                  </Combobox.Item>
                {:else}
                  <li role="presentation" class="p-2">{previewLoading ? "Loading items..." : previewError || "No matching items."}</li>
                {/each}
              </Combobox.Content>
            </Combobox.Positioner>
          </Portal>
        </Combobox>
      {/if}
    </div>
    <div class="flex items-center gap-1">
      <div role="status" class="flex items-center gap-1">
        {#if saveStatus === "failed"}
          <span>{ambiguousSave ? `Could not confirm a new area was saved: ${ambiguousAreas.join(", ")}. Copy your edits and check the saved content in another tab before leaving.` : "Could not save. Your edits are still here."}</span>
        {:else if saveStatus === "saving"}
          <LoaderPinwheelIcon
            title="Saving..."
            aria-hidden="true"
            class="stroke-primary-500"
          />
          <span>Saving...</span>
        {:else}
          <CheckIcon title="Saved" aria-hidden="true" class="stroke-success-500" />
          <span>Saved</span>
        {/if}
      </div>
      {#if saveStatus === "failed" && canRetry}
        <button type="button" class="btn preset-tonal" onclick={retrySaves}>Retry</button>
      {/if}
    </div>
  </nav>
  {#if navigationNotice}
    <p role="status">Please resolve any unsaved changes before leaving this page.</p>
  {/if}
  {#key iframeGeneration}
    <iframe
      id="content-view"
      src={currentSrc}
      {onload}
      title="Content View"
    ></iframe>
  {/key}
</div>

<style>
  .editor-view {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  #content-view {
    box-sizing: border-box;
    flex: 1 1 auto;
    width: 100%;
    /* Frame the edited page so the site cannot blend into the editor chrome. */
    border-inline: 1px solid var(--color-surface-500);
    border-bottom: 1px solid var(--color-surface-500);
  }
</style>

<script lang="ts">
  import debounce from "debounce";
  import type {
    YancyInputMessage,
    YancyIframeMessage,
    YancyEditMessage,
    YancyReadyMessage,
  } from "./types";
  import { CheckIcon, ChevronDownIcon, LoaderPinwheelIcon } from "@lucide/svelte";
  import { Menu, Portal } from "@skeletonlabs/skeleton-svelte";

  let {
    src = "/",
    storage = "./storage",
    onNavigate = () => {},
    onPageNotFound = () => {},
  }: {
    src: string;
    storage: string;
    onNavigate: (newLocation: string) => void;
    onPageNotFound: (path: string) => void;
  } = $props();
  let channel = new MessageChannel();
  let saving: boolean = $state(false);
  let pageTitle = $state("");
  let areas: YancyReadyMessage["areas"] = $state([]);
  const saveBlock = async (msg: YancyInputMessage) => {
    console.log("saving block", msg);
    let method = "POST",
      endpoint = "/yancy/api/blocks",
      blockId = msg.block.block_id;
    if (blockId) {
      endpoint += "/" + blockId;
      method = "PUT";
    }
    delete msg.block.block_id;
    const res = await fetch(endpoint, {
      method,
      body: JSON.stringify(msg.block),
    });
    if (!blockId) {
      const block = await res.json();
      // Send the new block data back down the pipe
      channel.port1.postMessage({ name: "update", block });
    }
    saving = false;
  };
  const handleSaveBlock = debounce(saveBlock, 1000);

  const onmessage = (e: MessageEvent<YancyIframeMessage>) => {
    console.debug("got message from iframe", e.data);
    if (e.data.name === "ready") {
      if (typeof e.data.version !== "undefined" && e.data.version < 0) {
        console.error("Yancy iframe version not supported by editor", {
          version: e.data.version,
        });
      }
      const ready = e.data as YancyReadyMessage;
      pageTitle = ready.title || "Untitled page";
      areas = ready.areas ?? [];
      console.debug("iframe reports location", e.data.location);
      onNavigate(e.data.location);

      console.debug("telling iframe to enable editing");
      channel.port1.postMessage({ version: 0, name: "enable", storage });
    } else if (e.data.name === "not_found") {
      onPageNotFound(e.data.location);
    } else if (e.data.name === "input") {
      // Iframe is going to send every message, it's up to the editor to debounce.
      saving = true;
      const inputEvent = e.data as YancyInputMessage;
      handleSaveBlock(inputEvent);
    } else if (e.data.name === "edit") {
      const editEvent = e.data as YancyEditMessage;
      // Editor is now active. Start your engines!
    }
  };

  const onload = (e: Event) => {
    console.debug("editor iframe loaded", e);
    pageTitle = "";
    areas = [];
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

  let iframe: HTMLIFrameElement;
  export function navigate(url: string) {
    pageTitle = "";
    areas = [];
    iframe.src = url;
  }
</script>

<div class="editor-view">
  <nav class="w-full flex justify-between p-1">
    <div>
      {#if pageTitle}
        <Menu>
          <Menu.Trigger class="btn preset-tonal">
            {pageTitle} <ChevronDownIcon class="size-4" />
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content data-theme="cerberus">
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
      &nbsp;
      <!-- TODO: route schema / filter / example item -->
    </div>
    <div role="status">
      {#if saving}
        <LoaderPinwheelIcon
          title="Saving..."
          class="stroke-primary-500 animate-spin"
        />
      {:else}
        <CheckIcon title="Saved" class="stroke-success-500" />
      {/if}
    </div>
  </nav>
  <iframe
    bind:this={iframe}
    id="content-view"
    {src}
    {onload}
    title="Content View"
  ></iframe>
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
  }
</style>

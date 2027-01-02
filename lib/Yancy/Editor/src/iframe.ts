import { Editor } from "@tiptap/core";
import {
  YancyCommandMessage,
  YancyEnableMessage,
  YancyUpdateMessage,
  YancyAreaFocusMessage,
  YancyCanNavigateMessage,
  YancySaveStateMessage,
} from "./types.js";
import ContentField from "./content-field.svelte";
import { mount } from "svelte";
// The built stylesheet is emitted next to this module and served from /editor/.
// The shadow root loads it with a <link> instead of an inline <style> for CSP.
import toolbarStylesUrl from "./iframe.css?url";

const isNotFound = document.documentElement.dataset.yancyNotFound === "1";
const Yancy = (window.Yancy ??= {});
// By default, only allow an editor on the same origin as this page
Yancy.allowOrigins ??= [window.location.origin];

/**
 * Check if the given origin is allowed to control this page. Strings must
 * match the origin exactly, and RegExps must match the entire origin.
 */
function isAllowedOrigin(origin: string): boolean {
  return (Yancy.allowOrigins ?? []).some((o) => {
    if (typeof o === "string") {
      return o === origin;
    }
    const m = origin.match(o);
    return m !== null && m.index === 0 && m[0] === origin;
  });
}

type YancyEditorMessage = {
  name: string;
};

/**
 * A map of block name to the editor instances for that block.
 */
let blockEditors: Map<string, Editor> = new Map();
const mountedBlocks = new Map<HTMLElement, { setContent: (content: string) => void }>();
let toolbarTarget: HTMLElement | undefined;

function getToolbarTarget(): HTMLElement {
  if (toolbarTarget) return toolbarTarget;
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = toolbarStylesUrl;
  toolbarTarget = document.createElement("div");
  root.append(link, toolbarTarget);
  document.body.append(host);
  return toolbarTarget;
}

let revision = 0;
let locallyDirty = false;
let previousInert = false;
const navigationLocks = new Set<number>();

function releaseNavigation(requestId: number) {
  if (!navigationLocks.delete(requestId)) return;
  if (navigationLocks.size === 0) document.body.inert = previousInert;
}

function blockPath(block: Element): string {
  const isStatic = block.getAttribute("static");
  return isStatic && isStatic !== "0" ? "*" : window.location.pathname;
}

function navigatesThisFrame(target: string | null): boolean {
  const effectiveTarget = target || document.querySelector("base[target]")?.getAttribute("target") || "_self";
  const normalizedTarget = effectiveTarget.toLowerCase();
  return normalizedTarget === "_self" || normalizedTarget === "_parent" ||
    normalizedTarget === "_top" || effectiveTarget === window.name;
}

function navigationBlocked(event: Event) {
  event.preventDefault();
  event.stopImmediatePropagation();
  Yancy.editorPort?.postMessage({ name: "navigation_blocked" });
}

window.addEventListener("click", (event) => {
  if (!locallyDirty || event.defaultPrevented || event.button !== 0 ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.composedPath().find(
    (target): target is HTMLAnchorElement | HTMLAreaElement =>
      (target instanceof HTMLAnchorElement || target instanceof HTMLAreaElement) && target.hasAttribute("href"),
  );
  if (!link || link.hasAttribute("download") || !navigatesThisFrame(link.getAttribute("target"))) return;
  navigationBlocked(event);
}, { capture: true });

window.addEventListener("submit", (event) => {
  if (!locallyDirty || event.defaultPrevented || !(event.target instanceof HTMLFormElement)) return;
  const submitter = event.submitter;
  const method = submitter?.getAttribute("formmethod") ?? event.target.getAttribute("method");
  if (method?.toLowerCase() === "dialog") return;
  const target = submitter?.getAttribute("formtarget") ?? event.target.getAttribute("target");
  if (navigatesThisFrame(target)) navigationBlocked(event);
}, { capture: true });

window.addEventListener("beforeunload", (event) => {
  if (!locallyDirty) return;
  event.preventDefault();
  event.returnValue = "";
});

/**
 * The name of the block that is currently focused (or, strictly, whose
 * editor has focus somewhere inside.)
 */
let focusedBlock: string = "";

/**
 * Get the Tiptap Editor instance currently in-focus, if any.
 */
function getFocusedEditor(): Editor {
  return blockEditors.get(focusedBlock);
}

function startEditor(block: HTMLElement, opts: YancyEnableMessage) {
  const blockId = block.getAttribute("block_id");
  const blockName = block.getAttribute("name");

  console.log("Starting editor in ", blockName, "(", blockId ?? "new", ")");
  // Get the content for the editor
  const content = block.innerHTML;
  // Clear out the existing content so the editor can replace it
  block.replaceChildren();
  const field = mount(ContentField, {
    target: block,
    props: {
      value: content,
      detachToolbar: true,
      toolbarTarget: getToolbarTarget(),
      storage: opts.storage,
      oninput(newContent) {
        const blockId = block.getAttribute("block_id");
        const blockData = {
          ...(blockId ? { block_id: blockId } : {}),
          name: blockName,
          path: blockPath(block),
          content: newContent,
        };
        for (const [other, field] of mountedBlocks) {
          if (other !== block && other.getAttribute("name") === blockName && blockPath(other) === blockData.path) {
            field.setContent(newContent);
          }
        }
        console.log("sending block to editor", blockData);
        revision += 1;
        locallyDirty = true;
        Yancy.editorPort.postMessage({
          name: "input",
          block: blockData,
          revision,
        });
      },
    },
  });
  mountedBlocks.set(block, field);
}

function handleBodyClick(e: PointerEvent) {
  const el = e.target as HTMLElement;
  const block = el.closest("y-block") as HTMLElement;
  if (block) {
    focusedBlock = block.getAttribute("name");
    console.log("focusing on block", focusedBlock);
  }
}

function enableEditing(opts: YancyEnableMessage) {
  // The shadow root does not get the editor page's theme, and the shadow
  // stylesheet cannot reach its host. Put the theme on the toolbar's Portal
  // target, so the toolbar and every menu and popover inherit it. The editor
  // page sends its own theme, so the iframe always matches the running editor.
  if (opts.theme) getToolbarTarget().setAttribute("data-theme", opts.theme);

  // Set up all the necessary Tiptap instances
  for (const block of document.querySelectorAll("y-block")) {
    if (!(block instanceof HTMLElement)) {
      continue;
    }
    startEditor(block, opts);
  }

  window.addEventListener("click", handleBodyClick);
}

function handleEvent(e: MessageEvent<YancyEditorMessage>) {
  console.debug("got message from editor", e);
  if (e.data.name === "enable") {
    const enableEvent = e.data as YancyEnableMessage;
    enableEditing(enableEvent);
  } else if (e.data.name === "focus_area") {
    const { index } = e.data as YancyAreaFocusMessage;
    const block = document.querySelectorAll("y-block")[index];
    const editable = block?.querySelector<HTMLElement>('[contenteditable="true"]');
    if (editable) {
      focusedBlock = block.getAttribute("name") ?? "";
      editable.focus();
    }
  } else if (e.data.name === "command" && focusedBlock) {
    // Fire command in editor
    const commandEvent = e.data as YancyCommandMessage;
    let chain = getFocusedEditor().chain();
    for (const c of commandEvent.command) {
      const [method, ...args] = typeof c === "string" ? [c] : c;
      if (typeof chain[method] !== "function") {
        console.error(`unknown editor command ${method}`);
        return;
      }
      chain = chain[method](...args);
    }
    chain.run();
  } else if (e.data.name === "save_state") {
    const state = e.data as YancySaveStateMessage;
    if (state.dirty) locallyDirty = true;
    else if (state.revision === revision) locallyDirty = false;
  } else if (e.data.name === "can_navigate") {
    const request = e.data as YancyCanNavigateMessage;
    if (!locallyDirty) {
      if (navigationLocks.size === 0) previousInert = !!document.body.inert;
      navigationLocks.add(request.requestId);
      document.body.inert = true;
    }
    Yancy.editorPort.postMessage({
      name: "navigation_state",
      requestId: request.requestId,
      dirty: locallyDirty,
    });
  } else if (e.data.name === "cancel_navigation") {
    releaseNavigation((e.data as YancyCanNavigateMessage).requestId);
  } else if (e.data.name === "update") {
    const { block } = e.data as YancyUpdateMessage;
    if (block?.block_id != null) {
      for (const element of document.querySelectorAll("y-block")) {
        if (element.getAttribute("name") === block.name && blockPath(element) === block.path) {
          element.setAttribute("block_id", block.block_id.toString());
        }
      }
    }
  }
}

window.addEventListener("message", (e: MessageEvent) => {
  console.debug("got window message", e);
  // Only handle Yancy editor initialization requests
  if (
    typeof e.data !== "string" ||
    !e.data.startsWith("Yancy.init") ||
    !e.ports[0]
  ) {
    return;
  }
  if (!isAllowedOrigin(e.origin)) {
    console.error(`origin ${e.origin} not allowed.`, {
      allowOrigins: Yancy.allowOrigins,
    });
    return;
  }

  const [, , version] = e.data.split(/:/);
  if (version < 0) {
    console.error("Yancy editor version not supported by iframe", { version });
    return;
  }
  Yancy.editorPort = e.ports[0];
  Yancy.editorPort.onmessage = handleEvent;
  console.debug('sending "ready" message');
  Yancy.editorPort.postMessage({
    version: 0,
    name: isNotFound ? "not_found" : "ready",
    title: document.title,
    areas: Array.from(document.querySelectorAll("y-block"), (block, index) => ({
      name: block.getAttribute("name") || "Unnamed area",
      index,
    })),
    location: window.location
      .toString()
      .replace(window.location.origin.toString(), ""),
  });
});

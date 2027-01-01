import { Editor } from "@tiptap/core";
import {
  YancyCommandMessage,
  YancyEnableMessage,
  YancyUpdateMessage,
  YancyAreaFocusMessage,
} from "./types.js";
import ContentField from "./content-field.svelte";
import { mount } from "svelte";
import "./iframe.css";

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

/**
 * A map of block name to the HTMLElement for that block
 */
let blockElements: Map<string, HTMLElement> = new Map();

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
  blockElements.set(blockName, block);

  console.log("Starting editor in ", blockName, "(", blockId ?? "new", ")");
  // Get the content for the editor
  const content = block.innerHTML;
  // Clear out the existing content so the editor can replace it
  block.replaceChildren();
  mount(ContentField, {
    target: block,
    props: {
      value: content,
      detachToolbar: true,
      storage: opts.storage,
      oninput(newContent) {
        const block = blockElements.get(blockName);
        const blockId = block.getAttribute("block_id");
        const blockPath = block.getAttribute("static")
          ? "*"
          : window.location.pathname;
        const blockData = {
          ...(blockId ? { block_id: blockId } : {}),
          name: blockName,
          path: blockPath,
          content: newContent,
        };
        console.log("sending block to editor", blockData);
        Yancy.editorPort.postMessage({
          name: "input",
          block: blockData,
        });
      },
    },
  });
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
    enableEditing(e.data);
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
  } else if (e.data.name === "update") {
    const updateEvent = e.data as YancyUpdateMessage;
    if (updateEvent.block && updateEvent.block.block_id) {
      const editor = getFocusedEditor();
      console.log(
        "Updating block ID",
        focusedBlock,
        updateEvent.block.block_id,
      );
      const block = blockElements.get(focusedBlock);
      block.setAttribute("block_id", updateEvent.block.block_id.toString());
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

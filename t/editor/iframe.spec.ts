import { expect, test, vi } from "vitest";

const editors = vi.hoisted(() => new Map<HTMLElement, (content: string) => void>());
const copies = vi.hoisted(() => new Map<HTMLElement, ReturnType<typeof vi.fn>>());
vi.mock("svelte", () => ({
  mount: (_component: unknown, options: { target: HTMLElement; props: { oninput: (content: string) => void } }) => {
    options.target.textContent = "editor content";
    editors.set(options.target, options.props.oninput);
    const setContent = vi.fn();
    copies.set(options.target, setContent);
    return { setContent };
  },
}));
vi.mock("../../lib/Yancy/Editor/src/content-field.svelte", () => ({ default: {} }));

test("iframe tracks revisions, correlates block IDs, and guards navigation", async () => {
  document.body.innerHTML = `
    <y-block name="shared" block_id="11">first</y-block>
    <y-block name="shared" block_id="22">second</y-block>
    <y-block name="shared" static="1" block_id="33">static</y-block>
    <y-block name="other" block_id="44">other</y-block>
    <a id="link" href="#next">Link</a><form id="form"><button>Submit</button></form>
  `;
  const blocks = Array.from(document.querySelectorAll<HTMLElement>("y-block"));
  const posted: any[] = [];
  const port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage(message: any) {
      posted.push(message);
      if (message.name === "input") send({ name: "can_navigate", requestId: 10 });
    },
  };
  function send(data: object) {
    port.onmessage!(new MessageEvent("message", { data }));
  }
  await import("../../lib/Yancy/Editor/src/" + "iframe.ts");
  window.dispatchEvent(new MessageEvent("message", {
    data: "Yancy.init::0",
    origin: window.location.origin,
    ports: [port as unknown as MessagePort],
  }));
  send({ name: "enable", storage: "", theme: "cerberus" });
  expect(editors.size).toBe(4);
  // The toolbar's Portal target carries the theme sent by the editor page,
  // so the shadow toolbar matches the running editor.
  const toolbarHost = Array.from(document.body.children).find((el) => el.shadowRoot);
  expect(toolbarHost?.shadowRoot?.querySelector('[data-theme="cerberus"]')).not.toBeNull();
  send({ name: "can_navigate", requestId: 1 });
  expect(posted.at(-1)).toEqual({ name: "navigation_state", requestId: 1, dirty: false });
  expect(document.body.inert).toBe(true);
  send({ name: "cancel_navigation", requestId: 1 });
  expect(document.body.inert).toBe(false);

  editors.get(blocks[0])!("first edit");
  expect(copies.get(blocks[1])).toHaveBeenCalledWith("first edit");
  expect(copies.get(blocks[2])).not.toHaveBeenCalled();
  expect(posted.slice(-2)).toEqual([
    { name: "input", revision: 1, block: { name: "shared", path: window.location.pathname, block_id: "11", content: "first edit" } },
    { name: "navigation_state", requestId: 10, dirty: true },
  ]);
  editors.get(blocks[1])!("second edit");
  expect(posted.at(-2).block.block_id).toBe("22");
  expect(posted.at(-2).revision).toBe(2);

  // The response belongs to both page blocks, regardless of which block is focused.
  blocks[3].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  send({ name: "update", block: { name: "shared", path: window.location.pathname, block_id: 99, content: "old content" } });
  expect(blocks.map((block) => block.getAttribute("block_id"))).toEqual(["99", "99", "33", "44"]);
  expect(blocks.map((block) => block.textContent)).toEqual(["editor content", "editor content", "editor content", "editor content"]);
  send({ name: "update", block: { name: "shared", path: "/another-page", block_id: 88 } });
  expect(blocks.map((block) => block.getAttribute("block_id"))).toEqual(["99", "99", "33", "44"]);
  send({ name: "update", block: { name: "shared", path: "*", block_id: 77 } });
  editors.get(blocks[2])!("static edit");
  expect(posted.at(-2)).toEqual({ name: "input", revision: 3, block: { name: "shared", path: "*", block_id: "77", content: "static edit" } });

  send({ name: "save_state", dirty: false, revision: 2 });
  send({ name: "can_navigate", requestId: 2 });
  expect(posted.at(-1)).toEqual({ name: "navigation_state", requestId: 2, dirty: true });
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);

  // Record the guard's result before suppressing jsdom's default navigation.
  function dispatchNavigation(target: Element, event: Event): boolean {
    let reached = false;
    let blocked = false;
    const suppress = (e: Event) => { reached = true; blocked = e.defaultPrevented; e.preventDefault(); };
    window.addEventListener(event.type, suppress);
    target.dispatchEvent(event);
    window.removeEventListener(event.type, suppress);
    return reached ? blocked : event.defaultPrevented;
  }
  const link = document.querySelector<HTMLAnchorElement>("#link")!;
  const click = (options: MouseEventInit = {}) => new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...options });
  expect(dispatchNavigation(link, click())).toBe(true);
  expect(posted.at(-1)).toEqual({ name: "navigation_blocked" });
  const shadowHost = document.createElement("div");
  const shadow = shadowHost.attachShadow({ mode: "open" });
  shadow.innerHTML = '<a href="/next"><span>Follow link</span></a>';
  document.body.append(shadowHost);
  expect(dispatchNavigation(shadow.querySelector("span")!, click({ composed: true }))).toBe(true);
  expect(posted.at(-1)).toEqual({ name: "navigation_blocked" });
  shadowHost.remove();
  expect(dispatchNavigation(link, click({ ctrlKey: true }))).toBe(false);
  expect(dispatchNavigation(link, click({ metaKey: true }))).toBe(false);
  expect(dispatchNavigation(link, click({ button: 1 }))).toBe(false);
  link.target = "_blank";
  expect(dispatchNavigation(link, click())).toBe(false);
  link.target = "_self";
  link.setAttribute("download", "");
  expect(dispatchNavigation(link, click())).toBe(false);
  link.removeAttribute("download");
  const handler = vi.fn((event: Event) => event.preventDefault());
  link.addEventListener("click", handler);
  expect(dispatchNavigation(link, click())).toBe(true);
  expect(handler).not.toHaveBeenCalled();
  link.removeEventListener("click", handler);

  const form = document.querySelector<HTMLFormElement>("#form")!;
  const button = form.querySelector("button")!;
  const submit = () => new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: button });
  expect(dispatchNavigation(form, submit())).toBe(true);
  expect(posted.at(-1)).toEqual({ name: "navigation_blocked" });
  button.setAttribute("formtarget", "_blank");
  expect(dispatchNavigation(form, submit())).toBe(false);
  button.removeAttribute("formtarget");
  form.setAttribute("method", "dialog");
  expect(dispatchNavigation(form, submit())).toBe(false);
  form.removeAttribute("method");
  send({ name: "save_state", dirty: false, revision: 3 });
  send({ name: "can_navigate", requestId: 3 });
  expect(posted.at(-1)).toEqual({ name: "navigation_state", requestId: 3, dirty: false });
  expect(document.body.inert).toBe(true);
  send({ name: "cancel_navigation", requestId: 3 });
  expect(document.body.inert).toBe(false);
  expect(dispatchNavigation(link, click())).toBe(false);
  expect(dispatchNavigation(form, submit())).toBe(false);
  const cleanUnload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(cleanUnload);
  expect(cleanUnload.defaultPrevented).toBe(false);
  send({ name: "save_state", dirty: true, revision: 3 });
  send({ name: "can_navigate", requestId: 4 });
  expect(posted.at(-1)).toEqual({ name: "navigation_state", requestId: 4, dirty: true });
});

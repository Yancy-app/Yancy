import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, expect, test, vi } from "vitest";
import ContentEditor from "../../lib/Yancy/Editor/src/content-editor.svelte";

afterEach(() => vi.restoreAllMocks());

async function openEditor() {
  const { component, rerender } = render(ContentEditor, { src: "/", storage: "/storage" });
  const iframe = screen.getByTitle("Content View") as HTMLIFrameElement;
  let port!: MessagePort;
  vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((...args: unknown[]) => {
    port = (args[2] as MessagePort[])[0];
  });
  await fireEvent.load(iframe);
  return { component, port, rerender };
}
test("identifies the page outline menu", async () => {
  const { port } = await openEditor();
  try {
    port.postMessage({ name: "ready", title: "Home", location: "/", areas: [] });
    const button = await screen.findByRole("button", { name: "Home page outline" });
    expect(button.querySelector("svg.lucide-list-tree")).toHaveAttribute("aria-hidden", "true");
  } finally {
    port.close();
  }
});

test("shows the selected preview item", async () => {
  const onSelectItem = vi.fn();
  const { rerender } = render(ContentEditor, {
    src: "/first",
    storage: "/storage",
    previewItems: [{ path: "/first", label: "First" }, { path: "/second", label: "Second" }],
    previewItem: "/first",
    previewLabel: "First",
    onSelectItem,
  });

  const picker = screen.getByRole("combobox", { name: "Preview item" }) as HTMLInputElement;
  expect(picker.tagName).toBe("INPUT");
  expect(picker.value).toBe("First");
  await rerender({ previewItem: "/second", previewLabel: "Second" });
  expect(picker.value).toBe("Second");
  expect(onSelectItem).not.toHaveBeenCalled();
});

test("shows a visible saved status", () => {
  render(ContentEditor, { src: "/", storage: "/storage" });

  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("Saved");
  expect(screen.getByText("Saved")).toBeVisible();
});

test("updates the preview when the source prop changes", async () => {
  const { rerender } = render(ContentEditor, { src: "/first", storage: "/storage" });
  await rerender({ src: "/second", storage: "/storage" });
  expect(screen.getByTitle("Content View")).toHaveAttribute("src", "/second");
});

test("does not change the preview source while edits are unsaved", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  const { port, rerender } = await openEditor();
  port.postMessage({ name: "input", revision: 1, block: { block_id: 1, name: "first", path: "/", content: "Edited" } });
  try {
    await screen.findByText("Saving...");
    await rerender({ src: "/second", storage: "/storage" });
    expect(screen.getByTitle("Content View")).toHaveAttribute("src", "/");
    await waitFor(() => expect(screen.getByRole("navigation")).toHaveTextContent("Saved"), { timeout: 3000 });
    expect(screen.getByTitle("Content View")).toHaveAttribute("src", "/");
  } finally {
    port.close();
  }
});

test("saves edits to different areas made within one debounce interval", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  render(ContentEditor, { src: "/", storage: "/storage" });

  const iframe = screen.getByTitle("Content View") as HTMLIFrameElement;
  let port!: MessagePort;
  vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((...args: unknown[]) => {
    port = (args[2] as MessagePort[])[0];
  });
  await fireEvent.load(iframe);
  port.postMessage({ name: "input", block: { block_id: 1, name: "first", path: "/", content: "First" } });
  port.postMessage({ name: "input", block: { block_id: 2, name: "second", path: "/", content: "Second" } });

  try {
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2), { timeout: 2500 });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(
      expect.arrayContaining(["/yancy/api/blocks/1", "/yancy/api/blocks/2"]),
    );
  } finally {
    port.close();
  }
});

test("does not show saved until every area has finished saving", async () => {
  const responses: Array<(response: Response) => void> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise((resolve) => responses.push(resolve)));
  render(ContentEditor, { src: "/", storage: "/storage" });
  const iframe = screen.getByTitle("Content View") as HTMLIFrameElement;
  let port!: MessagePort;
  vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((...args: unknown[]) => {
    port = (args[2] as MessagePort[])[0];
  });
  await fireEvent.load(iframe);
  port.postMessage({ name: "input", block: { block_id: 1, name: "first", path: "/", content: "First" } });
  port.postMessage({ name: "input", block: { block_id: 2, name: "second", path: "/", content: "Second" } });

  try {
    await waitFor(() => expect(responses).toHaveLength(2), { timeout: 3000 });
    responses[0](new Response(null, { status: 204 }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("status")).toHaveTextContent("Saving...");
    responses[1](new Response(null, { status: 204 }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
  } finally {
    responses.forEach((resolve) => resolve(new Response(null, { status: 204 })));
    port.close();
  }
});

test("retries a failed update without claiming it was saved", async () => {
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const { component, port } = await openEditor();
  port.postMessage({ name: "input", revision: 1, block: { block_id: 1, name: "first", path: "/", content: "Edited" } });
  try {
    await screen.findByText("Could not save. Your edits are still here.", {}, { timeout: 3000 });
    const status = screen.getByRole("status");
    expect(await component.canNavigate()).toBe(false);
    expect(status).not.toHaveTextContent("Saved");
    await fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(status).toHaveTextContent("Saved"));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await component.canNavigate()).toBe(true);
  } finally {
    port.close();
  }
});

test("blocks an ambiguous create instead of sending a duplicate", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Connection lost"));
  const { component, port } = await openEditor();
  port.postMessage({ name: "input", revision: 1, block: { name: "first", path: "/", content: "Edited" } });
  try {
    await screen.findByText(/Could not confirm a new area was saved/, {}, { timeout: 3000 });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(await component.canNavigate()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  } finally {
    port.close();
  }
});

test("serializes changes made while a new area is being created", async () => {
  let resolveCreate!: (response: Response) => void;
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockImplementationOnce(() => new Promise((resolve) => { resolveCreate = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const { port } = await openEditor();
  port.postMessage({ name: "input", revision: 1, block: { name: "first", path: "/", content: "First" } });
  try {
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { timeout: 3000 });
    port.postMessage({ name: "input", revision: 2, block: { name: "first", path: "/", content: "Latest" } });
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Saving...");
    resolveCreate(Response.json({ block_id: 42, name: "first", path: "/", content: "First" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(fetch.mock.calls[1][0]).toBe("/yancy/api/blocks/42");
    expect(fetch.mock.calls[1][1]?.method).toBe("PUT");
    expect(JSON.parse(fetch.mock.calls[1][1]?.body as string).content).toBe("Latest");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
  } finally {
    resolveCreate?.(Response.json({ block_id: 42, name: "first", path: "/", content: "First" }));
    port.close();
  }
});

test("uses a created block ID for a later input sent before the acknowledgement arrives", async () => {
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ block_id: 42, name: "first", path: "/", content: "First" }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const { port } = await openEditor();
  try {
    port.postMessage({ name: "input", revision: 1, block: { name: "first", path: "/", content: "First" } });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
    port.postMessage({ name: "input", revision: 2, block: { name: "first", path: "/", content: "Latest" } });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(fetch.mock.calls[1][0]).toBe("/yancy/api/blocks/42");
    expect(fetch.mock.calls[1][1]?.method).toBe("PUT");
  } finally {
    port.close();
  }
});

test("does not report an HTML login page as a saved update", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>Log in</html>", { status: 200 }));
  const { component, port } = await openEditor();
  try {
    port.postMessage({ name: "input", revision: 1, block: { block_id: 1, name: "first", path: "/", content: "Edited" } });
    await screen.findByText("Could not save. Your edits are still here.", {}, { timeout: 3000 });
    expect(await component.canNavigate()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    port.close();
  }
});

test("shows a static saving status until the save completes", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  render(ContentEditor, { src: "/", storage: "/storage" });

  const iframe = screen.getByTitle("Content View") as HTMLIFrameElement;
  let port!: MessagePort;
  vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((...args: unknown[]) => {
    port = (args[2] as MessagePort[])[0];
  });
  await fireEvent.load(iframe);
  port.postMessage({
    name: "input",
    block: { block_id: 1, name: "landing", path: "/", content: "Updated" },
  });

  await screen.findByTitle("Saving...");
  const status = screen.getByRole("status");
  try {
    expect(screen.queryByText("Saving...")).toBeVisible();
    expect(status.querySelector(".animate-spin")).toBeNull();
  } finally {
    await waitFor(() => expect(status).toHaveTextContent("Saved"), { timeout: 3000 });
    port.close();
  }
});

import { afterEach, expect, test, vi } from "vitest";
import { PreviewItems } from "../../lib/Yancy/Editor/src/preview-items.svelte";
import type { Page } from "../../lib/Yancy/Editor/src/types";

function artistPage(): Page {
  return {
    page_id: 42,
    name: "artist-page",
    pattern: "/artist/:slug",
    title: "",
    template: "",
    layout: "",
    method: "get",
    params: JSON.stringify({ schema: "artists" }),
  };
}

function listResponse(items: Record<string, unknown>[], total = items.length): Response {
  return new Response(JSON.stringify({ items, offset: 0, total }), {
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("open loads paths and exposes the page", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(listResponse([{ slug: "first" }, { slug: "second" }])),
  );
  const preview = new PreviewItems("/yancy");

  const paths = await preview.open(artistPage());

  expect(paths).toEqual(["/artist/first", "/artist/second"]);
  expect(preview.items).toEqual(paths);
  expect(preview.available).toBe(true);
  expect(preview.prefix).toBe("/artist/");
});

test("open rejects a page without a schema", async () => {
  const preview = new PreviewItems("/yancy");

  await expect(preview.open({ ...artistPage(), params: "{}" }))
    .rejects.toThrow("No schema attached");
});

test("search debounces and reports the matching paths", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(listResponse([{ slug: "second" }], 1)));
  const preview = new PreviewItems("/yancy");
  await preview.open(artistPage());
  const callsAfterOpen = fetch.mock.calls.length;

  preview.search("second");
  expect(fetch.mock.calls.length).toBe(callsAfterOpen);

  await vi.waitFor(() => expect(preview.items).toEqual(["/artist/second"]), { timeout: 2000 });
  expect(String(fetch.mock.calls[callsAfterOpen][0])).toContain("search=second");
  expect(preview.loading).toBe(false);
});

test("ignores an older search response", async () => {
  vi.useFakeTimers();
  let releaseSlow!: () => void;
  const slow = new Promise<Response>((resolve) => {
    releaseSlow = () => resolve(listResponse([{ slug: "slow" }], 1));
  });
  vi.spyOn(globalThis, "fetch").mockImplementation((input: RequestInfo | URL) => {
    return String(input).includes("search=slow")
      ? slow
      : Promise.resolve(listResponse([{ slug: "fast" }], 1));
  });
  const preview = new PreviewItems("/yancy");
  await preview.open(artistPage());

  preview.search("slow");
  await vi.advanceTimersByTimeAsync(200);
  preview.search("fast");
  await vi.advanceTimersByTimeAsync(200);
  expect(preview.items).toEqual(["/artist/fast"]);

  releaseSlow();
  await vi.advanceTimersByTimeAsync(0);
  expect(preview.items).toEqual(["/artist/fast"]);
});

test("reset clears the current page", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(listResponse([{ slug: "first" }], 1)));
  const preview = new PreviewItems("/yancy");
  await preview.open(artistPage());

  preview.reset();

  expect(preview.items).toEqual([]);
  expect(preview.page).toBeUndefined();
  expect(preview.available).toBe(false);
});

test("restore loads one exact item", async () => {
  const urls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input: RequestInfo | URL) => {
    urls.push(String(input));
    return Promise.resolve(listResponse([{ slug: "second" }], 1));
  });
  const preview = new PreviewItems("/yancy");

  await preview.restore("/artist/second", [artistPage()], () => true);

  expect(urls).toHaveLength(1);
  expect(urls[0]).toContain("values=");
  expect(preview.available).toBe(true);
  expect(preview.items).toEqual(["/artist/second"]);
});

test("restore ignores an item that does not match", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(listResponse([{ slug: "other" }], 1)));
  const preview = new PreviewItems("/yancy");

  await preview.restore("/artist/second", [artistPage()], () => true);

  expect(preview.available).toBe(false);
});

test("restore stops when navigation made the path stale", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(listResponse([{ slug: "second" }], 1)));
  const preview = new PreviewItems("/yancy");

  await preview.restore("/artist/second", [artistPage()], () => false);

  expect(preview.available).toBe(false);
});

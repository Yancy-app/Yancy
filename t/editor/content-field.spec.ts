import { render, waitFor } from "@testing-library/svelte";
import type { Editor } from "@tiptap/core";
import { expect, test, vi } from "vitest";
import ContentField from "../../lib/Yancy/Editor/src/content-field.svelte";

test("sends the latest of consecutive synchronous edits", async () => {
  const oninput = vi.fn();
  const { container } = render(ContentField, {
    value: "<p>Start</p>", id: "field", name: "field", label: "Field", oninput,
  });
  const element = container.querySelector<HTMLElement>(".tiptap") as HTMLElement & { editor: Editor };
  await new Promise((resolve) => setTimeout(resolve, 0));
  element.editor.commands.setContent("<p>First</p>");
  element.editor.commands.setContent("<p>Latest</p>");
  await waitFor(() => expect(oninput).toHaveBeenLastCalledWith("<p>Latest</p>"));
});

test("keeps mirrored content when the field renders again", async () => {
  const oninput = vi.fn();
  const { container, component } = render(ContentField, {
    value: "<p>Start</p>", id: "field", name: "field", label: "Field", oninput,
  });
  const element = container.querySelector<HTMLElement>(".tiptap") as HTMLElement & { editor: Editor };
  await new Promise((resolve) => setTimeout(resolve, 0));
  component.setContent("<p>Mirrored</p>");
  await new Promise((resolve) => setTimeout(resolve, 0));
  element.editor.commands.setTextSelection(1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(element.editor.getHTML()).toBe("<p>Mirrored</p>");
  element.editor.commands.insertContent(" updated");
  await waitFor(() => expect(oninput.mock.lastCall?.[0]).toContain("Mirrored"));
});

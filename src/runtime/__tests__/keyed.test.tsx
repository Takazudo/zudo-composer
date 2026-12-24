import { afterEach, expect, it } from "vitest";
import { computed, flush, For, getScope, signal, type Child, type Component, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { render, settle } from "../../test/render";
import { Keyed, nodeRenderKey } from "../keyed";
import { mountOwned, type OwnedRoot } from "../root";

const roots: OwnedRoot[] = [];
afterEach(() => { for (const root of roots.splice(0)) root.stop(); });

it("remounts its subtree only when the key changes", async () => {
  const events: string[] = [];
  const node = signal({ id: "hero", revision: 1, heading: "One" });
  function Pack(props: { heading: string }) {
    events.push(`setup ${props.heading}`);
    getScope().onCleanup(() => events.push(`cleanup ${props.heading}`));
    return <h2>{props.heading}</h2>;
  }
  const view = render(
    <Keyed value={node} by={(value) => nodeRenderKey(value.id, value.revision)}>
      {(value) => <Pack heading={value.value.heading} />}
    </Keyed>,
  );
  expect(view.getByRole("heading").textContent).toBe("One");
  node.value = { id: "hero", revision: 2, heading: "Two" };
  await settle();
  expect(view.getByRole("heading").textContent).toBe("Two");
  expect(events).toEqual(["setup One", "setup Two", "cleanup One"]);
  view.unmount();
  expect(events.at(-1)).toBe("cleanup Two");
});

it("builds the remount key from node id and props revision", () => {
  expect(nodeRenderKey("n1", 3)).toBe("n1@3");
  expect(nodeRenderKey("n1", 3)).not.toBe(nodeRenderKey("n1", 4));
});

const setups: string[] = [];

function Heading(props: { text: ReadonlySignal<string> }) {
  setups.push("Heading");
  return <h2>{props.text}</h2>;
}
function Paragraph(props: { text: ReadonlySignal<string> }) {
  setups.push("Paragraph");
  return <p>{props.text}</p>;
}
// Named slots are inert descriptions (or factories) passed as ordinary props.
function Card(props: { header: Child; children?: Child; tone: ReadonlySignal<string> }) {
  setups.push("Card");
  return (
    <article class={props.tone}>
      <header>{props.header}</header>
      <div class="body">{props.children}</div>
    </article>
  );
}

const registry: Record<string, Component<{ text: ReadonlySignal<string> }>> = { heading: Heading, paragraph: Paragraph };

it("updates dynamic props in place, swaps a component held in a keyed signal and renders nested slots", async () => {
  const kind = signal<keyof typeof registry>("heading");
  const text = signal("Hello");
  const tone = signal("tone-a");
  // Component replacement = one-item For keyed by the component id. The item
  // carries the component value itself (signals may hold any value).
  const selected = computed(() => [{ id: kind.value, render: registry[kind.value]! }]);

  function Host() {
    return (
      <Card tone={tone} header={<Card tone={tone} header={<span>inner</span>}>nested body</Card>}>
        <For each={selected} by={(item) => item.id}>
          {(item) => {
            const Selected = item.value.render;
            return <Selected text={text} />;
          }}
        </For>
      </Card>
    );
  }
  setups.length = 0;
  const root = mountOwned(Host, {});
  roots.push(root);
  expect(root.handle).not.toBeNull();
  expect(root.host.querySelector("header header span")!.textContent).toBe("inner");
  const h2 = root.host.querySelector("h2")!;
  const outer = root.host.querySelector("article")!;

  text.value = "World";
  tone.value = "tone-b";
  await flush();
  expect(root.host.querySelector("h2")).toBe(h2);
  expect(h2.textContent).toBe("World");
  expect(outer.className).toBe("tone-b");
  expect(root.host.querySelector("article article")!.className).toBe("tone-b");

  kind.value = "paragraph";
  await flush();
  expect(root.host.querySelector("h2")).toBeNull();
  expect(root.host.querySelector("p")!.textContent).toBe("World");
  expect(root.host.querySelector("article")).toBe(outer);
  expect(setups).toEqual(["Card", "Card", "Heading", "Paragraph"]);
});

it("moves existing nodes on a keyed reorder and keeps focus, text selection and typed value", async () => {
  const items = signal<readonly { id: string; label: string }[]>([
    { id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" },
  ]);
  const itemSetups: string[] = [];
  function List() {
    return (
      <ol>
        <For each={items} by={(item) => item.id}>
          {(item) => {
            itemSetups.push(item.value.id);
            const label = computed(() => item.value.label);
            return <li data-id={item.value.id}><input aria-label={label} defaultValue={item.value.id} /></li>;
          }}
        </For>
      </ol>
    );
  }
  const root = mountOwned(List, {});
  roots.push(root);
  const before = new Map([...root.host.querySelectorAll("li")].map((li) => [li.dataset.id!, li]));
  const inputB = before.get("b")!.querySelector("input")!;
  inputB.value = "edited b";
  inputB.focus();
  inputB.setSelectionRange(2, 6);

  items.value = [{ id: "c", label: "C" }, { id: "a", label: "A2" }, { id: "b", label: "B" }];
  await flush();
  const after = [...root.host.querySelectorAll("li")];
  expect(after.map((li) => li.dataset.id)).toEqual(["c", "a", "b"]);
  for (const li of after) expect(li).toBe(before.get(li.dataset.id!));
  expect(document.activeElement).toBe(inputB);
  expect([inputB.selectionStart, inputB.selectionEnd]).toEqual([2, 6]);
  expect(inputB.value).toBe("edited b");
  expect(before.get("a")!.querySelector("input")!.getAttribute("aria-label")).toBe("A2");
  expect(itemSetups).toEqual(["a", "b", "c"]);
});

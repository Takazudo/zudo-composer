import { afterEach, expect, it } from "vitest";
import { batch, computed, flush, For, signal, type Signal } from "@takazudo/zfb/zudo-react";
import { mountOwned, type OwnedRoot } from "../root";

const roots: OwnedRoot[] = [];
afterEach(() => { for (const root of roots.splice(0)) root.stop(); });

interface Option { value: string; label: string }

// Option lists are static per <select>; a plain helper (not a component) must
// produce the <option> children (zudo-react parser-context rule).
function optionElement(option: Option) {
  return <option value={option.value}>{option.label}</option>;
}

it("rebuilds a select per option revision and keeps its model valid against the new options", async () => {
  const options = signal({ rev: 1, list: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }] as readonly Option[] });
  const selected: Signal<string> = signal("b");
  const versions = computed(() => [options.value]);

  // Set options and model in one batch: the next select validates its model
  // against its new static options (ZR_MODEL_VALUE otherwise).
  function replaceOptions(list: readonly Option[]) {
    if (!list.some((o) => o.value === selected.value)) selected.value = list[0]?.value ?? "";
    options.value = { rev: options.value.rev + 1, list };
  }

  function Picker() {
    return (
      <label>
        Composition
        <For each={versions} by={(v) => v.rev}>
          {(v) => <select modelValue={selected}>{v.value.list.map(optionElement)}</select>}
        </For>
      </label>
    );
  }
  const root = mountOwned(Picker, {});
  roots.push(root);
  expect(root.handle).not.toBeNull();
  let select = root.host.querySelector("select")!;
  expect(select.value).toBe("b");

  select.value = "a";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  expect(selected.value).toBe("a");

  batch(() => replaceOptions([{ value: "a", label: "Alpha" }, { value: "c", label: "Gamma" }]));
  await flush();
  select = root.host.querySelector("select")!;
  expect([...select.options].map((o) => o.label)).toEqual(["Alpha", "Gamma"]);
  expect(select.value).toBe("a");

  batch(() => replaceOptions([{ value: "d", label: "Delta" }]));
  await flush();
  select = root.host.querySelector("select")!;
  expect(select.value).toBe("d");
  expect(selected.value).toBe("d");
  expect(root.diagnostics).toEqual([]);
});

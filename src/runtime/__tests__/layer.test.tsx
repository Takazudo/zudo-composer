import { afterEach, expect, it } from "vitest";
import { flush, getScope, Show, signal, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import { COMPOSER_LAYER_BUILD, ownLayer } from "../layer";
import { mountOwned, type OwnedRoot } from "../root";

const roots: OwnedRoot[] = [];
afterEach(() => { for (const root of roots.splice(0)) root.stop(); document.body.replaceChildren(); });

it("mounts a body-level layer on its owner's activation, keeps signals live and stops with the owner", async () => {
  const pageOpen = signal(true);
  const text = signal("first");
  let layerRoot: (() => OwnedRoot | null) | undefined;
  function Menu(props: { text: Signal<string> }) {
    return <div role="menu">{props.text}</div>;
  }
  function Toolbar() {
    layerRoot = ownLayer(getScope(), Menu, { text }).root;
    return <nav>toolbar</nav>;
  }
  function Page() {
    return <section><Show when={pageOpen}>{() => <Toolbar />}</Show></section>;
  }
  const page = mountOwned(Page, {});
  roots.push(page);
  await flush();
  const layer = document.querySelector("[data-composer-layer]")!;
  expect(layer.parentElement).toBe(document.body);
  expect(page.host.contains(layer)).toBe(false);
  expect(layerRoot?.()?.handle?.identity).toEqual({ component: "Menu", build: COMPOSER_LAYER_BUILD });
  text.value = "second";
  await flush();
  expect(layer.textContent).toBe("second");

  pageOpen.value = false;
  await flush();
  expect(document.querySelector("[data-composer-layer]")).toBeNull();
  expect(layerRoot?.()).toBeNull();
});

function DialogBody(props: { open: Signal<boolean>; restore: Ref<HTMLElement>; name: string; log: string[] }) {
  const scope = getScope();
  const first: Ref<HTMLInputElement> = { current: null };
  scope.onActivate(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    props.restore.current = opener;
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      props.log.push(`escape ${props.name}`);
      props.open.value = false;
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      props.log.push(`closed ${props.name}`);
      if (opener?.isConnected) opener.focus();
    };
  });
  return (
    <div role="dialog" aria-modal="true" aria-label={props.name}>
      <input ref={first} aria-label={`${props.name} name`} />
    </div>
  );
}

it("removes a layer's document listener together with the layer when its owner closes", async () => {
  const pageOpen = signal(true);
  const menuOpen = signal(true);
  const restore: Ref<HTMLElement> = { current: null };
  const log: string[] = [];
  function Menu(props: { open: Signal<boolean> }) {
    return <Show when={props.open}>{() => <DialogBody open={props.open} restore={restore} name="menu" log={log} />}</Show>;
  }
  function Toolbar() {
    ownLayer(getScope(), Menu, { open: menuOpen });
    return <nav style={{ overflow: "hidden", "max-height": "2rem" }}><button>Insert</button></nav>;
  }
  function Page() {
    return <section><Show when={pageOpen}>{() => <Toolbar />}</Show></section>;
  }
  const page = mountOwned(Page, {});
  roots.push(page);
  await flush();
  const layer = document.querySelector("[data-composer-layer]")!;
  expect(layer.parentElement).toBe(document.body);
  expect(page.host.contains(layer)).toBe(false);
  expect(layer.querySelector("[role=dialog]")).not.toBeNull();

  pageOpen.value = false;
  await flush();
  expect(document.querySelector("[data-composer-layer]")).toBeNull();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(log).toEqual(["closed menu"]);
});

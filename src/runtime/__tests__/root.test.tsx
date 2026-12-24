import { afterEach, describe, expect, it, vi } from "vitest";
import { computed, flush, For, getScope, Show, signal, type ReadonlySignal, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import { COMPOSER_ROOT_BUILD, createOwnedRootHost, mountOwned, mountOwnedChild, type OwnedRoot } from "../root";

const roots: OwnedRoot[] = [];
afterEach(() => { for (const root of roots.splice(0)) root.stop(); document.body.replaceChildren(); });

describe("owned roots", () => {
  it("creates a connected host carrying the zudo-react/1 skip-SSR wrapper contract", () => {
    const parent = document.createElement("section");
    document.body.append(parent);
    const host = createOwnedRootHost({ component: "Panel", build: "b1" }, parent);
    expect(host.parentElement).toBe(parent);
    expect(Object.fromEntries([...host.attributes].map((attribute) => [attribute.name, attribute.value]))).toEqual({
      "data-zfb-island-skip-ssr": "Panel",
      "data-zfb-transport": "json/1",
      "data-zfb-protocol": "zudo-react/1",
      "data-zfb-build": "b1",
    });
  });

  it("mounts a component by its name, updates through signals and stops idempotently", async () => {
    const label = signal("one");
    const events: string[] = [];
    function Panel(props: { label: typeof label }) {
      getScope().onCleanup(() => events.push("cleanup"));
      return <p>{props.label}</p>;
    }
    const root = mountOwned(Panel, { label });
    roots.push(root);
    expect(root.handle?.identity).toEqual({ component: "Panel", build: COMPOSER_ROOT_BUILD });
    expect(root.host.getAttribute("data-zfb-island-skip-ssr")).toBe("Panel");
    const paragraph = root.host.querySelector("p")!;
    label.value = "two";
    await flush();
    expect(root.host.querySelector("p")).toBe(paragraph);
    expect(paragraph.textContent).toBe("two");
    root.stop();
    root.stop();
    expect(root.host.isConnected).toBe(false);
    expect(events).toEqual(["cleanup"]);
  });

  it("requires an identity for an anonymous component and honours an explicit name and build", () => {
    const anonymous = [() => <p>x</p>][0]!;
    expect(() => mountOwned(anonymous, {})).toThrow(/explicit `name`/);
    const root = mountOwned(anonymous, {}, { name: "Named", build: "layer" });
    roots.push(root);
    expect(root.handle?.identity).toEqual({ component: "Named", build: "layer" });
  });

  it("reports a refused mount with a null handle and its diagnostics", () => {
    const reported: string[] = [];
    function Broken(): never { throw new Error("setup failed"); }
    const root = mountOwnedChild(<Broken />, { identity: { component: "Broken", build: "b" }, report: (diagnostic) => reported.push(diagnostic.code) });
    roots.push(root);
    expect(root.handle).toBeNull();
    expect(root.diagnostics.length).toBeGreaterThan(0);
    expect(reported).toEqual(root.diagnostics.map((diagnostic) => diagnostic.code));
  });

  it("cancels a mount whose signal is already aborted", () => {
    const controller = new AbortController();
    controller.abort();
    const root = mountOwned(function Panel() { return <p>never</p>; }, {}, { signal: controller.signal });
    roots.push(root);
    expect(root.handle).toBeNull();
    expect(root.diagnostics.map((diagnostic) => diagnostic.code)).toContain("ZR_CANCELLED");
    expect(root.host.childNodes).toHaveLength(0);
  });

  it("keeps the DOM on dispose and clears it on unmount", () => {
    function Panel() { return <p>panel</p>; }
    const root = mountOwned(Panel, {});
    roots.push(root);
    root.handle!.dispose();
    expect(root.handle!.disposed).toBe(true);
    expect(root.host.textContent).toBe("panel");
    root.handle!.unmount();
    expect(root.host.textContent).toBe("");
  });

  // Without an explicit reporter an update-phase failure must stay visible:
  // the zudo-react default logs it, so a root Composer owns does too.
  it("logs an update-phase diagnostic to the console when no reporter is given", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const open = signal(false);
      function Panel() {
        return <Show when={open}>{() => <select><option>{computed(() => "a")}{"b"}</option></select>}</Show>;
      }
      const root = mountOwned(Panel, {});
      roots.push(root);
      open.value = true;
      await flush();
      expect(root.diagnostics.map((diagnostic) => diagnostic.code)).toContain("ZR_SUBSCRIBER_ERROR");
      expect(errors).toHaveBeenCalledWith(expect.stringMatching(/^ZR_SUBSCRIBER_ERROR at .*\(Panel, update\)/), expect.objectContaining({ code: "ZR_SUBSCRIBER_ERROR" }));
    } finally {
      errors.mockRestore();
    }
  });
});

// Composer threads per-root services as explicit props instead of an ambient
// context, so nothing can leak between two roots mounted side by side.
interface WorkspaceServices {
  readonly workspaceId: string;
  readonly theme: ReadonlySignal<"light" | "dark">;
  readonly log: string[];
}

function Leaf(props: { services: WorkspaceServices; name: string }) {
  props.services.log.push(`setup ${props.name}`);
  const text = computed(() => `${props.services.workspaceId}:${props.name}:${props.services.theme.value}`);
  return <li data-leaf={props.name}>{text}</li>;
}

function Shell(props: { services: WorkspaceServices; open: ReadonlySignal<boolean>; items: ReadonlySignal<readonly string[]> }) {
  const { services } = props;
  return (
    <section data-workspace={services.workspaceId}>
      <Show when={props.open}>
        {() => (
          <ul>
            <For each={props.items} by={(name) => name}>
              {(name) => <Leaf services={services} name={name.value} />}
            </For>
          </ul>
        )}
      </Show>
    </section>
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("owned root boundaries", () => {
  it("gives two concurrent roots their own services, reaching late-created descendants without leaking", async () => {
    const themeA: Signal<"light" | "dark"> = signal("light");
    const themeB: Signal<"light" | "dark"> = signal("dark");
    const servicesA: WorkspaceServices = { workspaceId: "A", theme: themeA, log: [] };
    const servicesB: WorkspaceServices = { workspaceId: "B", theme: themeB, log: [] };
    const open = signal(false);
    const itemsA = signal<readonly string[]>(["x"]);
    const itemsB = signal<readonly string[]>(["y", "z"]);

    roots.push(mountOwned(Shell, { services: servicesA, open, items: itemsA }));
    roots.push(mountOwned(Shell, { services: servicesB, open, items: itemsB }));
    expect(roots.every((root) => root.handle !== null)).toBe(true);

    // Descendants are created after setup returned (Show branch + For items).
    open.value = true;
    await Promise.resolve();
    await flush();
    const [a, b] = roots.map((root) => [...root.host.querySelectorAll("li")].map((li) => li.textContent));
    expect(a).toEqual(["A:x:light"]);
    expect(b).toEqual(["B:y:dark", "B:z:dark"]);

    itemsA.value = ["x", "w"];
    themeB.value = "light";
    await flush();
    expect([...roots[0]!.host.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["A:x:light", "A:w:light"]);
    expect([...roots[1]!.host.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["B:y:light", "B:z:light"]);
    expect(servicesA.log).toEqual(["setup x", "setup w"]);
    expect(servicesB.log).toEqual(["setup y", "setup z"]);
  });

  it("runs each route visit's lifecycle once and ignores late async work from a visit already left", async () => {
    const events: string[] = [];
    const loads = new Map<number, ReturnType<typeof deferred<string>>>();
    const route = signal<{ path: string; visit: number }>({ path: "/content", visit: 1 });
    const visits = computed(() => [route.value]);

    function RoutePage(props: { path: string; visit: number }) {
      const scope = getScope();
      const body = signal("loading");
      events.push(`setup ${props.visit}`);
      scope.onCleanup(() => events.push(`cleanup ${props.visit}`));
      scope.onActivate(() => {
        events.push(`activate ${props.visit}`);
        const load = deferred<string>();
        loads.set(props.visit, load);
        void load.promise.then((text) => {
          if (scope.abortSignal.aborted) { events.push(`ignored ${props.visit}`); return; }
          body.value = text;
        });
      });
      return <main data-visit={props.visit}>{body}</main>;
    }

    function Router() {
      return (
        <div>
          <For each={visits} by={(item) => `${item.path}#${item.visit}`}>
            {(item) => <RoutePage path={item.value.path} visit={item.value.visit} />}
          </For>
        </div>
      );
    }

    const root = mountOwned(Router, {});
    roots.push(root);
    expect(root.handle).not.toBeNull();
    loads.get(1)!.resolve("content page");
    await new Promise((r) => setTimeout(r));
    await flush();
    expect(root.host.querySelector("main")!.textContent).toBe("content page");

    // Leave before visit 2's load resolves, then revisit the same path.
    route.value = { path: "/mapping", visit: 2 };
    await flush();
    route.value = { path: "/content", visit: 3 };
    await flush();
    loads.get(2)!.resolve("stale mapping");
    loads.get(3)!.resolve("fresh content");
    await new Promise((r) => setTimeout(r));
    await flush();
    expect(root.host.querySelectorAll("main")).toHaveLength(1);
    expect(root.host.querySelector("main")!.textContent).toBe("fresh content");
    expect(events).toEqual([
      "setup 1", "activate 1",
      "setup 2", "cleanup 1", "activate 2",
      "setup 3", "cleanup 2", "activate 3",
      "ignored 2",
    ]);

    root.stop();
    expect(events.filter((e) => e === "cleanup 3")).toHaveLength(1);
  });

  it("accepts a message only from the current revision, its own frame and its own origin, and posts once per revision", async () => {
    interface Ack { type: "composer:rendered"; revision: number; route: string }
    const revision = signal(1);
    const route = signal("/about");
    const acked = signal<number | null>(null);
    const status = computed(() => (acked.value === revision.value ? "ready" : "pending"));
    const frame: Ref<HTMLIFrameElement> = { current: null };
    const posted: unknown[] = [];

    function PreviewHost() {
      const scope = getScope();
      scope.onActivate(() => {
        const receive = (event: MessageEvent) => {
          const data = event.data as Partial<Ack> | null;
          if (event.origin !== location.origin) return;
          if (event.source !== frame.current?.contentWindow) return;
          if (data?.type !== "composer:rendered" || data.route !== route.value) return;
          if (data.revision !== revision.value) return; // stale revision refused
          acked.value = data.revision;
        };
        window.addEventListener("message", receive);
        return () => window.removeEventListener("message", receive);
      });
      // Each revision change posts a render request after DOM commit.
      scope.effect(() => {
        const message = { type: "composer:render", revision: revision.value, route: route.value };
        frame.current?.contentWindow?.postMessage(message, location.origin);
      });
      return (
        <div>
          <iframe ref={frame} title="Preview" />
          <output data-status={status}>{status}</output>
        </div>
      );
    }
    const root = mountOwned(PreviewHost, {});
    roots.push(root);
    const win = frame.current!.contentWindow!;
    vi.spyOn(win, "postMessage").mockImplementation((message: unknown) => { posted.push(message); });
    revision.value = 2;
    await flush();
    expect(posted).toEqual([{ type: "composer:render", revision: 2, route: "/about" }]);

    const send = (data: Ack, init: { origin?: string; source?: Window | null } = {}) =>
      window.dispatchEvent(new MessageEvent("message", { data, origin: init.origin ?? location.origin, source: init.source === undefined ? win : init.source }));

    send({ type: "composer:rendered", revision: 1, route: "/about" });
    send({ type: "composer:rendered", revision: 2, route: "/about" }, { origin: "https://evil.example" });
    send({ type: "composer:rendered", revision: 2, route: "/about" }, { source: window });
    send({ type: "composer:rendered", revision: 2, route: "/other" });
    await flush();
    const output = root.host.querySelector("output")!;
    expect(output.textContent).toBe("pending");

    send({ type: "composer:rendered", revision: 2, route: "/about" });
    await flush();
    expect(output.textContent).toBe("ready");

    revision.value = 3;
    await flush();
    expect(output.dataset.status).toBe("pending");
    send({ type: "composer:rendered", revision: 2, route: "/about" });
    await flush();
    expect(output.textContent).toBe("pending");
    expect(posted.at(-1)).toEqual({ type: "composer:render", revision: 3, route: "/about" });
  });
});

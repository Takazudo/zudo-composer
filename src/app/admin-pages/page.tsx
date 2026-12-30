import { computed, getScope, Show, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { Button } from "../../components/ui";
import controls from "../../components/ui/ui.css?inline";
import { mountOwnedChild } from "../../runtime";
import type { AdminPageIdentity } from "../../shared/admin-page-access";
import type { ThemeController } from "../../theme/theme";
import { bindDocumentTitle } from "../document-title";
import { MessagePage } from "../message-page";
import { formatIntent, isNativeVisitorUrl } from "../route-intents";
import type { AdminPageEntry, AdminRegistry } from "./contract";

interface PageProps {
  page: AdminPageEntry;
  url: URL;
  send: AdminRegistry["send"];
  theme: ThemeController;
  navigate(href: string): boolean;
  setUnsaved(dirty: boolean): void;
}

export function AdminPage({ page, url, send, theme, navigate, setUnsaved }: PageProps): Child {
  const scope = getScope();
  const host: Ref<HTMLDivElement> = { current: null };
  const state = signal<"loading" | "denied" | "failed" | "ready">("loading");
  bindDocumentTitle(scope, () => [page.label]);
  scope.onActivate(() => {
    const abort = new AbortController();
    const { signal } = abort;
    const cleanups: (() => void)[] = [];
    const shadow = host.current!.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = controls;
    const root = document.createElement("main");
    root.style.height = "100%";
    shadow.append(style, root);
    const stop = () => {
      if (signal.aborted) return;
      abort.abort();
      for (const clean of cleanups.reverse()) {
        try { clean(); } catch { /* One host cleanup must not block the next destination. */ }
      }
      shadow.replaceChildren();
      setUnsaved(false);
    };
    const deny = () => { if (!signal.aborted) { stop(); state.value = "denied"; } };
    const open = async () => {
      const response = await send({ pageId: page.id, operation: null }, signal);
      if (response.status === 403 || response.status === 401) return deny();
      if (!response.ok) throw new Error();
      const { projectId, actorId, grants, locale } = await response.json() as AdminPageIdentity;
      if (signal.aborted) return;
      if (!projectId || !actorId || !Array.isArray(grants) || !page.permissions.every(grant => grants.includes(grant))) return deny();
      const { mount } = await page.load();
      if (signal.aborted) return;
      const cleanup = await mount(root, {
        projectId, actorId, grants, locale, url, prefix: page.prefix, signal,
        get theme() { return theme.getSnapshot().resolved; },
        setUnsaved: dirty => { if (!signal.aborted) setUnsaved(dirty); },
        navigate: href => !signal.aborted && navigate(href),
        preview: visitorUrl => !signal.aborted && isNativeVisitorUrl(visitorUrl) && navigate(formatIntent({ route: "composer", mode: "page", visitorUrl })),
        async request(operation, input) {
          signal.throwIfAborted();
          const result = await send({ pageId: page.id, actorId, projectId, operation, input }, signal);
          if (result.status === 401 || result.status === 403) deny();
          if (!result.ok) throw new Error("Page operation failed.");
          const { value } = await result.json() as { value: unknown };
          signal.throwIfAborted();
          return value;
        },
        button(parent, label, onClick, variant = "default") {
          signal.throwIfAborted();
          if (!root.contains(parent)) throw new Error("A control must belong to this page.");
          const button = mountOwnedChild(<Button variant={variant} on:click={onClick}>{label}</Button>, {
            identity: { component: "AdminButton", build: "zudo-composer" }, parent, signal,
          });
          cleanups.push(button.stop);
        },
      });
      if (signal.aborted) { cleanup?.(); return; }
      if (cleanup) cleanups.push(cleanup);
      state.value = "ready";
    };
    void open().catch(() => { if (!signal.aborted) { stop(); state.value = "failed"; } });
    return stop;
  });
  return <>
    <div ref={host} class="cms-admin-page" hidden={computed(() => state.value !== "ready")} />
    <Show when={computed(() => state.value === "loading")}>{() => <MessagePage title={`Opening ${page.label}…`} busy />}</Show>
    <Show when={computed(() => state.value === "denied")}>{() => <MessagePage title="Access denied"><p>Your account cannot open this page.</p></MessagePage>}</Show>
    <Show when={computed(() => state.value === "failed")}>{() => <MessagePage title={`${page.label} could not be opened`}><p>Reload to try again or open another section.</p></MessagePage>}</Show>
  </>;
}

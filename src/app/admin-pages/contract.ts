import type { AdminPageIdentity, AdminPageRequest } from "../../shared/admin-page-access";
import type { AdminPageConfig } from "../../shared/admin-pages";

export interface AdminPageContext extends AdminPageIdentity {
  readonly prefix: string;
  /** The editor address at mount. Navigating to another address starts a new scope. */
  readonly url: URL;
  readonly signal: AbortSignal;
  readonly theme: "light" | "dark";
  navigate(href: string): boolean;
  preview(visitorUrl: string): boolean;
  setUnsaved(dirty: boolean): void;
  request(operation: string, input?: unknown): Promise<unknown>;
  /** Composer controls mounted within this page, disposed automatically on exit. */
  button(parent: HTMLElement, label: string, onClick: () => void, variant?: "default" | "primary" | "danger"): void;
}

export interface AdminPageModule {
  mount(root: HTMLElement, context: AdminPageContext): void | (() => void) | Promise<void | (() => void)>;
}

export interface AdminPageEntry extends AdminPageConfig {
  load(): Promise<AdminPageModule>;
}

export interface AdminRegistry {
  pages: readonly AdminPageEntry[];
  send(data: AdminPageRequest, signal: AbortSignal): Promise<Response>;
}

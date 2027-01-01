import type { Plugin } from "vite";
import type { AdminPageConfig } from "../src/shared/admin-pages";
import type { AdminPageService } from "../src/shared/admin-page-access";

export function adminPagesPlugin(workspaceRoot: string, pages: readonly AdminPageConfig[], options: {
  authoringBase?: string;
  service?: AdminPageService;
}): Plugin;

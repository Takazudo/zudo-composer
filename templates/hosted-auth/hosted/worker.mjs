/* global Response, Request, URL */
import { readinessResponse, withProjectMember } from "zudo-composer/hosted-teams";
import { createTeamsConsole, html } from "zudo-composer/hosted-teams/console";
import stylesheet from "zudo-composer/hosted-teams/console.css";
import { passwords } from "./passwords.mjs";

const projectId = "studio";
const href = "/workspace/studio";
const headers = { "Cache-Control": "private, no-store" };
const deny = status => new Response(null, { status, headers });

async function provisioned(db, id) {
  try {
    return !!await db.prepare("SELECT 1 FROM review WHERE project=?").bind(id).first();
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.origin !== env.AUTH_ORIGIN) return deny(403);
    const path = url.pathname;
    // Only the compiled visitor page and its immutable public resources.
    if (path === "/" || /^\/assets\/index-[\w-]+\.(css|js)$/.test(path) ||
        /^\/uploaded-assets\/sha256-[a-f0-9]{64}\.png$/.test(path)) {
      if (!["GET", "HEAD"].includes(request.method)) return deny(405);
      return env.PUBLIC.fetch(new Request(url, { method: request.method }));
    }
    if (!!env.GOOGLE_CLIENT_ID !== !!env.GOOGLE_CLIENT_SECRET || !env.CONTENT || !env.MAIL) return deny(503);
    const options = env.PASSWORDS === "enabled" ? { passwords } : {};
    if (path === "/ready") {
      const response = await readinessResponse(request, env, options);
      return response.status === 204 && !await provisioned(env.CONTENT, projectId) ? deny(503) : response;
    }
    const ja = env.LOCALE === "ja";
    const title = ja ? "作業スペース" : "Workspace";
    const teams = createTeamsConsole({
      ...options, stylesheet, locale: ja ? "ja" : "en", homePath: "/team",
      projectCreation: "bootstrap-only", bootstrapProject: { id: projectId, name: "Studio" },
      projectLinks: id => id === projectId ? [{ href, label: title }] : [],
    });
    if (path === href || path === href + "/approve") {
      const write = path !== href;
      if (request.method !== (write ? "POST" : "GET")) return deny(405);
      return withProjectMember(request, env, projectId, write ? "admin" : "member", async actor => {
        let item;
        try {
          if (write) {
            const result = await env.CONTENT.prepare("UPDATE review SET approved=1 WHERE project=? AND approved=0").bind(actor.projectId).run();
            if (result.meta?.changes !== 1) return deny(await provisioned(env.CONTENT, actor.projectId) ? 409 : 503);
            return new Response(null, { status: 303, headers: { ...headers, Location: href } });
          }
          item = await env.CONTENT.prepare("SELECT title,approved FROM review WHERE project=?").bind(actor.projectId).first();
          if (!item) return deny(503);
        } catch {
          return deny(503);
        }
        return teams.hostPage(request, env, {
          href, title, projectId, minRole: "member",
          async body() {
            return html`<section class="zc-teams-panel__part"><h2>${title}</h2><p>${item.title}</p>
              <p role="status">${item.approved ? (ja ? "承認済み" : "Approved") : (ja ? "確認待ち" : "Pending review")}</p>
              ${actor.role === "admin" && !item.approved ? html`<form method="post" action="/workspace/studio/approve">
                <button class="zc-button zc-button--primary" type="submit">${ja ? "承認する" : "Approve"}</button></form>` : null}</section>`;
          },
        });
      });
    }
    if (path === "/team") {
      if (request.method !== "GET") return deny(405);
      url.pathname = "/";
      return teams.fetch(new Request(url, request), env, ctx);
    }
    return teams.fetch(request, env, ctx);
  },
};

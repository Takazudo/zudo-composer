import { THEME_COOKIE, type ThemeController } from "../../theme/theme";

/** The pages the CMS draws on its server, such as the team console, cannot read this page's storage. A cookie tells them the appearance. */
export function shareTheme(
  controller: Pick<ThemeController, "getSnapshot" | "subscribe">,
  page: { cookie: string } = document,
  secure: boolean = location.protocol === "https:",
): () => void {
  const write = () => {
    page.cookie = `${THEME_COOKIE}=${controller.getSnapshot().preference}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
  };
  write();
  return controller.subscribe(write);
}

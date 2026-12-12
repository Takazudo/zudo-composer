import { formatIntent, parseIntent } from "./route-intents";

export type AuthoringMode = "canvas" | "library";

export function authoringMode(location: string): AuthoringMode | undefined {
  const result = parseIntent(location);
  if (result.status === "invalid") return undefined;
  if (result.status === "matched" && result.intent.route === "composer") {
    if ("mode" in result.intent) return "canvas";
    if ("action" in result.intent) return undefined;
  }
  return /^\/(composer|content|assets|mapping|sitemapper)(\?|$)/u.test(location) ? "library" : undefined;
}

export function createModeHistory() {
  const destinations = {
    canvas: formatIntent({ route: "composer", mode: "page" }),
    library: "/content",
  };
  return {
    visit(location: string) {
      const mode = authoringMode(location);
      if (mode) destinations[mode] = location;
    },
    destination: (mode: AuthoringMode) => destinations[mode],
  };
}

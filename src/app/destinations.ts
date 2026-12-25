import type { LineIconName } from "../components/icons/line-icon";

export type DestinationId = "sitemapper" | "content" | "assets" | "composer" | "mapping";

export interface Destination {
  readonly id: DestinationId;
  readonly label: string;
  readonly href: string;
  readonly icon: LineIconName;
}

/** Every authoring route; Home (`/`) opens the Sitemap. */
export const DESTINATIONS: readonly Destination[] = [
  { id: "sitemapper", label: "Sitemap", href: "/sitemapper", icon: "network" },
  { id: "content", label: "Content", href: "/content", icon: "files" },
  { id: "assets", label: "Assets", href: "/assets", icon: "image" },
  { id: "composer", label: "Compositions", href: "/composer", icon: "layers" },
  { id: "mapping", label: "Content rules", href: "/mapping", icon: "git-fork" },
];

/** The primary navigation; Content rules are reached from search and from a page's Structure. */
export const primaryDestinations: readonly Destination[] = DESTINATIONS.filter((destination) => destination.id !== "mapping");

/** The destination a pathname is inside, or `null` for an unknown route. */
export function currentDestination(path: string): Destination | null {
  const pathname = (path === "" ? "/" : path).split(/[?#]/)[0];
  const normalized = pathname === "/" ? "/sitemapper" : pathname;
  return DESTINATIONS.find((destination) => destination.href === normalized) ?? null;
}

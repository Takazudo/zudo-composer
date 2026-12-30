import { insidePage, type AdminPageConfig } from "../shared/admin-pages";
import type { LineIconName } from "../components/icons/line-icon";

export type DestinationId = "sitemapper" | "content" | "assets" | "composer" | "mapping";

export interface Destination {
  readonly id: DestinationId | `admin:${string}`;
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

export interface Navigation {
  readonly primary: readonly Destination[];
  readonly all: readonly Destination[];
}

export function navigationFor(pages: readonly AdminPageConfig[] = []): Navigation {
  if (!pages.length) return { primary: primaryDestinations, all: DESTINATIONS };
  const extra = pages.map(({ id, label, prefix, icon }): Destination => ({ id: `admin:${id}`, label, href: prefix, icon }));
  return { primary: [...primaryDestinations, ...extra], all: [...DESTINATIONS, ...extra] };
}

/** The destination a pathname is inside, or `null` for an unknown route. */
export function currentDestination(path: string, navigation = navigationFor()): Destination | null {
  const pathname = (path === "" ? "/" : path).split(/[?#]/)[0];
  const normalized = pathname === "/" ? "/sitemapper" : pathname;
  return navigation.all.find(({ id, href }) => id.startsWith("admin:") ? insidePage(normalized, href) : href === normalized) ?? null;
}

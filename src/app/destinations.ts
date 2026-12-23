import { ComposerIcon, ContentIcon, FolderIcon, MappingIcon, SitemapperIcon, type IconComponent } from "../components/icons";

export type DestinationId = "sitemapper" | "content" | "assets" | "composer" | "mapping";

export interface Destination {
  readonly id: DestinationId;
  readonly label: string;
  readonly href: string;
  readonly icon: IconComponent;
}

/** Every authoring route; Home (`/`) opens the Sitemap. */
export const DESTINATIONS: readonly Destination[] = [
  { id: "sitemapper", label: "Sitemap", href: "/sitemapper", icon: SitemapperIcon },
  { id: "content", label: "Content", href: "/content", icon: ContentIcon },
  { id: "assets", label: "Assets", href: "/assets", icon: FolderIcon },
  { id: "composer", label: "Compositions", href: "/composer", icon: ComposerIcon },
  { id: "mapping", label: "Mapping rules", href: "/mapping", icon: MappingIcon },
];

/** The primary navigation; Mapping rules are reached from search and from pages. */
export const sourceDestinations: readonly Destination[] = DESTINATIONS.filter((destination) => destination.id !== "mapping");

/** The destination a pathname is inside, or `null` for an unknown route. */
export function currentDestination(path: string): Destination | null {
  const pathname = (path === "" ? "/" : path).split(/[?#]/)[0];
  const normalized = pathname === "/" ? "/sitemapper" : pathname;
  return DESTINATIONS.find((destination) => destination.href === normalized) ?? null;
}

import { Show, computed, getScope, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { createItemRegistry, linkItem, type ItemHost } from "./item-registry";
import { currentRouteSegment, nonEmpty, readingMinutes, visibilityView } from "./runtime";
import { answerLink, requestLink, slotLink } from "./slot-link";

const CAPTION = "font-blog-sans text-blog-caption font-blog-medium";
const CAPS = `${CAPTION} uppercase tracking-blog-caps`;

export type ArticleListMode = "all" | "exclude-route";

export interface ArticleFilter {
  activeTag: string;
  mode: ArticleListMode;
  routeSegment: string;
}

export interface ArticleCardData { slug: string; tags: ReadonlySignal<readonly string[]> }

const CARD_TAG = slotLink<ItemHost<string, never>>("blog-card-tag");
const FILTER = slotLink<{ active: ReadonlySignal<string>; choose(tag: string): void }>("blog-filter");

/** Answered by `blog.article-list` and `blog.related-articles`; the view is whether the card shows. */
export const ARTICLE_CARD_LINK = slotLink<ItemHost<ArticleCardData, boolean>>("blog-article-card");

function readTagParam(): string {
  if (typeof location === "undefined") return "";
  return new URLSearchParams(location.search).get("tag") ?? "";
}

function writeTagParam(tag: string): void {
  if (typeof location === "undefined" || typeof history === "undefined") return;
  const url = new URL(location.href);
  if (tag) url.searchParams.set("tag", tag); else url.searchParams.delete("tag");
  history.replaceState(history.state, "", url);
}

const GRID_COLUMNS = {
  "1": "grid-cols-1",
  "2": "grid-cols-1 blog-sm:grid-cols-2",
  "3": "grid-cols-1 blog-sm:grid-cols-2 blog-lg:grid-cols-3",
} as const;

export interface ArticleListProps {
  chips?: boolean;
  columns?: "1" | "2" | "3";
  mode?: ArticleListMode;
  emptyText?: string;
  filters?: Child | object;
  articles?: Child | object;
}

export function ArticleList({ chips = false, columns = "2", mode = "all", emptyText = "No articles here yet.", filters, articles }: ArticleListProps) {
  const activeTag = signal(chips ? readTagParam() : "");
  const measured = signal(false);
  const routeSegment = currentRouteSegment();
  const { ordered, host } = createItemRegistry<ArticleCardData, boolean>(() => view.value.visible);
  const view: ReadonlySignal<ReturnType<typeof visibilityView<ArticleCardData>>> = computed(() => {
    const filter: ArticleFilter = { activeTag: chips ? activeTag.value : "", mode, routeSegment };
    return visibilityView(ordered.value, (card) => articleCardVisible(filter, card));
  });
  getScope().onActivate(() => {
    measured.value = true;
  });
  const choose = (tag: string) => {
    activeTag.value = tag;
    writeTagParam(tag);
  };
  return (
    <div class="mx-auto max-w-blog-page" on:blog-article-card={answerLink(ARTICLE_CARD_LINK, host)}>
      {chips ? (
        <div class="mb-blog-vsp-md flex flex-wrap items-center gap-blog-hsp-xs" role="group" aria-label="Filter by tag" on:blog-filter={answerLink(FILTER, { active: activeTag, choose })}>
          <Tag label="All" slug="" variant="filter" />
          {filters as Child}
          <Show when={measured}>
            {() => <span class={`ml-auto ${CAPTION} text-blog-muted`} aria-live="polite">{computed(() => (view.value.count === 1 ? "1 article" : `${view.value.count} articles`))}</span>}
          </Show>
        </div>
      ) : null}
      <div class={`grid gap-x-blog-hsp-md gap-y-blog-vsp-lg blog-lg:gap-x-blog-hsp-lg ${GRID_COLUMNS[columns]}`}>{articles as Child}</div>
      <Show when={computed(() => measured.value && view.value.count === 0)}>
        {() => <p class={`${CAPTION} text-blog-muted`}>{emptyText}</p>}
      </Show>
    </div>
  );
}

export interface ArticleCardProps {
  title?: string;
  href?: string;
  intro?: string;
  date?: string;
  src?: string;
  alt?: string;
  tags?: Child | object;
  slug?: string;
}

/** The card's own filter rule against its host list; no host means always shown. */
export function articleCardVisible(list: ArticleFilter | null, card: ArticleCardData): boolean {
  if (!list) return true;
  if (list.activeTag && !card.tags.value.includes(list.activeTag)) return false;
  if (list.mode === "exclude-route" && card.slug && card.slug === list.routeSegment) return false;
  return true;
}

export function ArticleCard({ title = "Untitled article", href = "#", intro = "", date = "", src = "", alt = "", tags, slug = "" }: ArticleCardProps) {
  const element: Ref<HTMLElement> = { current: null };
  const labels = createItemRegistry<string, never>(() => new Map<string, never>());
  const slugs = computed(() => labels.ordered.value.map(([, value]) => value));
  const visible = linkItem(ARTICLE_CARD_LINK, { tags: slugs, slug }, element);
  return (
    <article ref={element} on:blog-card-tag={answerLink(CARD_TAG, labels.host)} class="border-t border-blog-border pt-blog-vsp-sm" hidden={computed(() => visible.value === false)} data-slug={slug || undefined}>
      {src ? <img class="mb-blog-vsp-sm block aspect-blog-cover w-full object-cover" src={src} alt={alt} loading="lazy" /> : null}
      <p class={`${CAPS} text-blog-muted [&>span:not(:first-child)]:hidden`}>{date}{tags as Child}</p>
      <h3 class="mt-blog-vsp-xs font-blog-serif text-blog-h3 font-blog-semibold text-blog-fg-strong">
        <a class="hover:underline" href={href}>{title}</a>
      </h3>
      {intro ? <p class="mt-blog-vsp-sm font-blog-serif text-blog-body text-blog-fg">{intro}</p> : null}
    </article>
  );
}

export interface ArticleHeaderProps {
  eyebrow?: Child | object;
  title?: string;
  intro?: string;
  authorName?: string;
  authorHref?: string;
  date?: string;
  body?: string;
  src?: string;
  alt?: string;
  caption?: string;
  /** Byline avatar slot. A slot, not `authorAvatarSrc`, because the release asset pass pins managed URLs only in props named src/href/poster/url. */
  // A single slot: the contract types it framework-neutrally, bigint included.
  avatar?: Child | object | bigint;
}

export interface AvatarProps {
  src?: string;
  alt?: string;
}

export function Avatar({ src = "", alt = "" }: AvatarProps) {
  return src ? <img class="size-blog-avatar-sm rounded-blog-avatar object-cover" src={src} alt={alt} /> : null;
}

export function ArticleHeader({ eyebrow = "", title = "Article title", intro = "", authorName = "", authorHref = "", date = "", body = "", src = "", alt = "", caption = "", avatar }: ArticleHeaderProps) {
  const minutes = readingMinutes(body.length);
  const meta = nonEmpty([date, minutes ? `${minutes} min read` : ""]);
  return (
    <header class="pt-blog-vsp-xl">
      <div class="mx-auto max-w-blog-measure">
        {eyebrow as Child}
        <h1 data-blog-inline class="mt-blog-vsp-xs font-blog-serif text-blog-h1-sm font-blog-semibold text-blog-fg-strong blog-md:text-blog-h1">{title}</h1>
        {intro ? <p class="mt-blog-vsp-sm font-blog-serif text-blog-lead text-blog-fg">{intro}</p> : null}
        {authorName || meta.length ? (
          <div class="mt-blog-vsp-md flex items-center gap-blog-hsp-sm">
            {avatar as Child}
            <p class={`${CAPTION} text-blog-muted`}>
              {authorName ? (authorHref ? <a class="text-blog-fg-strong hover:underline" href={authorHref}>{authorName}</a> : <span class="text-blog-fg-strong">{authorName}</span>) : null}
              {meta.map((part) => <span key={part}><span aria-hidden="true" class="px-blog-hsp-xs">·</span>{part}</span>)}
            </p>
          </div>
        ) : null}
      </div>
      {src ? (
        <figure class="mt-blog-vsp-lg">
          <img class="block aspect-blog-cover w-full object-cover" src={src} alt={alt} />
          {caption ? <figcaption class={`mx-auto mt-blog-vsp-xs max-w-blog-measure ${CAPTION} text-blog-muted`}>{caption}</figcaption> : null}
        </figure>
      ) : null}
    </header>
  );
}

export interface TagProps {
  label: string;
  slug: string;
  variant: "link" | "card" | "heading" | "filter";
}

export function Tag({ label, slug, variant }: TagProps) {
  if (variant === "heading") return <p class={`${CAPS} text-blog-muted`}>{label}</p>;
  if (variant === "card") {
    const element: Ref<HTMLSpanElement> = { current: null };
    linkItem(CARD_TAG, slug, element);
    return <span ref={element}> · {label}</span>;
  }
  if (variant === "link") return <li><a class={`${CAPS} text-blog-muted hover:underline`} href={`/${slug}`}>{label}</a></li>;
  const button: Ref<HTMLButtonElement> = { current: null };
  const filter = signal<NonNullable<typeof FILTER.value> | undefined>(undefined);
  getScope().onActivate(() => { filter.value = requestLink(FILTER, button.current); });
  const active = computed(() => (filter.value?.active.value ?? "") === slug);
  return (
    <button type="button" ref={button} aria-pressed={active} on:click={() => filter.value?.choose(slug)}
      class={computed(() => `px-blog-hsp-sm py-blog-vsp-xs ${CAPS} ${active.value ? "bg-blog-surface-2 text-blog-fg-strong" : "text-blog-muted hover:underline"}`)}>
      {label}
    </button>
  );
}

export interface TagListProps {
  tags?: Child | object;
}

export function TagList({ tags }: TagListProps) {
  return tags ? <ul class="mx-auto flex max-w-blog-measure flex-wrap gap-blog-hsp-xs py-blog-vsp-md empty:hidden" aria-label="Tags">{tags as Child}</ul> : null;
}

export interface AuthorCardProps {
  name?: string;
  href?: string;
  bio?: string;
  src?: string;
  alt?: string;
  variant?: "inline" | "hero";
}

export function AuthorCard({ name = "Author", href = "", bio = "", src = "", alt = "", variant = "inline" }: AuthorCardProps) {
  if (variant === "hero") {
    return (
      <header class="mx-auto flex max-w-blog-measure flex-col gap-blog-vsp-sm pt-blog-vsp-xl pb-blog-vsp-lg blog-md:flex-row blog-md:items-center blog-md:gap-blog-hsp-xl">
        {src ? <img class="size-blog-avatar-lg shrink-0 rounded-blog-avatar object-cover" src={src} alt={alt} /> : null}
        <div>
          <p class={`${CAPS} text-blog-muted`}>Author</p>
          <h1 class="mt-blog-vsp-xs font-blog-serif text-blog-h1-sm font-blog-semibold text-blog-fg-strong blog-md:text-blog-h1">{name}</h1>
          {bio ? <p class="mt-blog-vsp-sm font-blog-serif text-blog-lead text-blog-fg">{bio}</p> : null}
        </div>
      </header>
    );
  }
  return (
    <aside class="mx-auto mt-blog-vsp-lg flex max-w-blog-measure gap-blog-hsp-sm border-t border-blog-border pt-blog-vsp-md">
      {src ? <img class="size-blog-avatar-lg shrink-0 rounded-blog-avatar object-cover" src={src} alt={alt} /> : null}
      <div>
        <p class="font-blog-serif text-blog-h3 font-blog-semibold text-blog-fg-strong">
          {href ? <a class="hover:underline" href={href}>{name}</a> : name}
        </p>
        {bio ? <p class="mt-blog-vsp-xs font-blog-serif text-blog-body text-blog-fg">{bio}</p> : null}
      </div>
    </aside>
  );
}

export interface AuthorGridProps {
  authors?: Child | object;
}

export function AuthorGrid({ authors }: AuthorGridProps) {
  return <div class="mx-auto grid max-w-blog-page grid-cols-1 gap-x-blog-hsp-lg blog-md:grid-cols-2 [&>aside]:mt-[0]">{authors as Child}</div>;
}

export interface RelatedArticlesProps {
  heading?: string;
  limit?: number;
  articles?: Child | object;
}

export function RelatedArticles({ heading = "", limit = 3, articles }: RelatedArticlesProps) {
  const filter: ArticleFilter = { activeTag: "", mode: "exclude-route", routeSegment: currentRouteSegment() };
  const { ordered, host } = createItemRegistry<ArticleCardData, boolean>(() => view.value.visible);
  const view: ReadonlySignal<ReturnType<typeof visibilityView<ArticleCardData>>> = computed(() => visibilityView(ordered.value, (card) => articleCardVisible(filter, card), limit));
  return (
    <div class="mx-auto max-w-blog-page" on:blog-article-card={answerLink(ARTICLE_CARD_LINK, host)}>
      {heading ? <h2 class="mb-blog-vsp-md font-blog-serif text-blog-h2 font-blog-semibold text-blog-fg-strong">{heading}</h2> : null}
      <div class="grid grid-cols-1 gap-x-blog-hsp-md gap-y-blog-vsp-lg blog-sm:grid-cols-2 blog-lg:grid-cols-3 blog-lg:gap-x-blog-hsp-lg">{articles as Child}</div>
    </div>
  );
}

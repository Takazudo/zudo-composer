import { computed, getScope, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { createMenu, Menu, MenuItem } from "../../components/overlay";
import { LineIcon } from "../../components/icons/line-icon";
import { read, type MaybeSignal } from "../../components/reactive";
import type { ThemeController, ThemeSnapshot } from "../../theme/theme";
import { currentDestination, navigationFor, type Navigation } from "../destinations";
import type { AccountLink } from "../provider-integration";
import { AccountMenu } from "./account-menu";
import { IconButton } from "./controls";

export interface TopBarProps {
  /** The current location, with or without a query. */
  path: MaybeSignal<string>;
  navigation?: Navigation;
  themeController: ThemeController;
  themeSnapshot: MaybeSignal<ThemeSnapshot>;
  /** What the host offers the person signed in; none where nobody signs in. */
  account?: readonly AccountLink[];
  onSearch: () => void;
  onHelp: () => void;
}

function ProductMark(): Child {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.9" stroke-linejoin="round" aria-hidden="true">
      <path d="M5 5h10L5 15h10" />
    </svg>
  );
}

/** The bar every destination shares: product, destinations, search, appearance and help. */
export function TopBar({ path, navigation = navigationFor(), themeController, themeSnapshot, account = [], onSearch, onHelp }: TopBarProps): Child {
  const dark = computed(() => read(themeSnapshot).resolved === "dark");
  const current = computed(() => currentDestination(read(path), navigation));
  const links = navigation.primary.map(({ href, label, icon }) => (
    <a key={href} class="cms-act" href={href} aria-current={computed(() => (current.value?.href === href ? "page" as const : undefined))}>
      <LineIcon name={icon} size={18} />{label}
    </a>
  ));
  return (
    <header class="cms-bar cms-ui">
      <div class="cms-logo"><span class="cms-zmark"><ProductMark /></span><b>zudo-composer</b></div>
      <span class="cms-sep" />
      {navigation.primary.some(page => page.id.startsWith("admin:"))
        ? <ExtendedNavigation navigation={navigation} title={computed(() => current.value?.label ?? "Sections")}>{links}</ExtendedNavigation>
        : <nav class="cms-topnav" aria-label="Main">{links}</nav>}
      <span class="cms-spacer" />
      <span class="cms-find-wrap">
        <button type="button" class="cms-find" aria-label="Search pages and content" aria-keyshortcuts="Meta+K Control+K /" on:click={onSearch}>
          <LineIcon name="search" size={16} /><span>Search</span>
        </button>
        <kbd aria-hidden="true">⌘ K</kbd>
      </span>
      <span class="cms-sep cms-sep--small" />
      <IconButton
        icon={computed(() => (dark.value ? "moon" as const : "sun" as const))}
        label={computed(() => (dark.value ? "Switch to light mode" : "Switch to dark mode"))}
        class="cms-bar__theme"
        onClick={() => themeController.setPreference(dark.value ? "light" : "dark")}
      />
      <IconButton icon="circle-help" label="Help" class="cms-bar__help" onClick={onHelp} />
      {account.length > 0 ? <AccountMenu links={account} /> : null}
    </header>
  );
}

/** Measure the actual links, including the host labels, at the current font size. */
function ExtendedNavigation({ children, navigation, title }: { children: Child; navigation: Navigation; title: MaybeSignal<string> }): Child {
  const nav: Ref<HTMLElement> = { current: null };
  const row: Ref<HTMLDivElement> = { current: null };
  const trigger: Ref<HTMLButtonElement> = { current: null };
  const compact = signal(false);
  const menu = createMenu(trigger, { align: "start" });
  getScope().onActivate(() => {
    if (!nav.current || !row.current || typeof ResizeObserver === "undefined") return;
    const bar = nav.current, links = row.current;
    const measure = () => {
      compact.value = links.getBoundingClientRect().width > bar.getBoundingClientRect().width;
      if (!compact.value) menu.closeMenu({ restoreFocus: false });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(links);
    measure();
    return () => observer.disconnect();
  });
  return <nav ref={nav} class="cms-topnav cms-topnav--extended" aria-label="Main">
    <div ref={row} class="cms-topnav__links" aria-hidden={compact}>{children}</div>
    <button ref={trigger} class="cms-topnav__sections" type="button" hidden={computed(() => !compact.value)}
      aria-label={computed(() => `Sections, ${read(title)}`)} {...menu.triggerProps}>
      <span>{title}</span><LineIcon name="chevron-down" size={16} />
    </button>
    <Menu controller={menu} label="Sections">
      {navigation.primary.map(({ href, label, icon }) => <MenuItem key={href} href={href} icon={icon}>{label}</MenuItem>)}
    </Menu>
  </nav>;
}

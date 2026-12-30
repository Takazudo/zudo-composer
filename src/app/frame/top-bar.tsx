import { computed, getScope, type Child, type Ref } from "@takazudo/zfb/zudo-react";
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
  const nav: Ref<HTMLElement> = { current: null };
  const extended = navigation.primary.some(page => page.id.startsWith("admin:"));
  const current = computed(() => currentDestination(read(path), navigation)?.href);
  if (extended) getScope().effect(() => {
    const href = current.value;
    const frame = requestAnimationFrame(() => {
      const link = [...nav.current?.querySelectorAll("a") ?? []].find(item => item.getAttribute("href") === href);
      link?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  });
  return (
    <header class="cms-bar cms-ui">
      <div class="cms-logo"><span class="cms-zmark"><ProductMark /></span><b>zudo-composer</b></div>
      <span class="cms-sep" />
      <nav ref={nav} class={extended ? "cms-topnav cms-topnav--extended" : "cms-topnav"} aria-label="Main">
        {navigation.primary.map(({ href, label, icon }) => (
          <a key={href} class="cms-act" href={href} aria-current={computed(() => (current.value === href ? "page" as const : undefined))}>
            <LineIcon name={icon} size={18} />{label}
          </a>
        ))}
      </nav>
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

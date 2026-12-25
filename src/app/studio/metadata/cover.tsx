import { computed, getScope, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { followExternal } from "../../../components/reactive";
import { Rebuild } from "../../../components/rebuild";
import type { SiteHead } from "../../../site-project/page-head";

/** The site's name stands in the picture like a logo: a short one large, a longer one still on one line. */
function nameSize(name: string): string {
  const width = [...name].reduce((total, letter) => total + (letter.codePointAt(0)! >= 0x2e80 ? 1 : .5), 0);
  return `font-size:${Math.min(12.7, 75 / width).toFixed(2)}cqw`;
}

/** What a shared link shows: the page's own picture, the site's, or the site's name where neither loads. */
export function Cover({ site, image }: { site: SiteHead; image: ReadonlySignal<string | undefined> }): Child {
  const address = computed(() => image.value ?? site.image ?? "");
  const failed = signal("");
  followExternal(getScope(), address, () => { failed.value = ""; });
  const shown = computed(() => (address.value === failed.value ? "" : address.value));
  return (
    <div class="cms-cover">
      <Rebuild value={shown}>{(url) => (url
        ? <img class="cms-cover__photo" src={url} alt="" on:error={() => { failed.value = url; }} />
        : <div class="cms-cover__site"><div style={nameSize(site.name)}>{site.name}</div>{site.tagline ? <span>{site.tagline}</span> : null}</div>
      )}</Rebuild>
    </div>
  );
}

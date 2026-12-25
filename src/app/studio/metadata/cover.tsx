import { computed, getScope, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { followExternal } from "../../../components/reactive";
import { Rebuild } from "../../../components/rebuild";
import type { SiteHead } from "../../../site-project/page-head";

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
        : <div class="cms-cover__site"><div>{site.name}</div>{site.tagline ? <span>{site.tagline}</span> : null}</div>
      )}</Rebuild>
    </div>
  );
}

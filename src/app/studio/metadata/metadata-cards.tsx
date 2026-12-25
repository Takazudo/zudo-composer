import { computed, For, getScope, Show, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { memo } from "../../../components/reactive";
import { SegmentedControl } from "../../../components/ui";
import type { ValueControlContext } from "../../../features/content/value-control";
import { Keyed } from "../../../runtime";
import { headMarkup, imageUse, resolvePageHead, socialFieldIds } from "../../../site-project/page-head";
import { IconButton } from "../../frame/controls";
import { readablePath } from "../readable-path";
import type { PreviewVersion, StudioState } from "../studio-state";
import { Cover } from "./cover";
import { findSocialImage, openMetadata, shownValues, siteHead, type OpenMetadata } from "./metadata-state";
import "./metadata.css";

const VERSIONS = [{ value: "original", label: "Original" }, { value: "draft", label: "Draft" }] as const;

/** The page as a search engine and a shared link show it, in place of the page itself. */
export function MetadataCards({ studio, context }: { studio: StudioState; context: ValueControlContext }): Child {
  return (
    <section class="cms-meta-view" aria-label="Metadata preview">
      <div class="cms-meta-toolbar">
        <IconButton class="cms-meta-mobile" icon="chevron-left" size={18} label="Back to metadata fields" onClick={() => { studio.metaPreview.value = false; }} />
        <h2 class="cms-viewbar__heading"><LineIcon name="eye" size={18} />Preview</h2>
        <span class="cms-spacer" />
        <SegmentedControl<PreviewVersion> class="cms-seg--versions" label="Metadata version" mode="pressed" options={VERSIONS} value={studio.version} onChange={(version) => { studio.version.value = version; }} />
      </div>
      <Keyed value={openMetadata(studio)} by={(page) => (page ? `${page.pathname}\n${page.key}` : "")}>{(page) => (page.value ? <Cards studio={studio} context={context} page={page.value} /> : null)}</Keyed>
    </section>
  );
}

function Cards({ studio, context, page }: { studio: StudioState; context: ValueControlContext; page: OpenMetadata }): Child {
  const { fields, pathname } = page;
  const site = siteHead(studio);
  const values = shownValues(studio, page);
  const image = findSocialImage(getScope(), context.services, () => (fields.ogImage === undefined ? undefined : values.value[fields.ogImage]));
  const own = computed(() => image.value?.url);
  const head = computed(() => resolvePageHead({ fields, values: values.value, site, pathname, ...(own.value === undefined ? {} : { image: own.value }) }));
  const host = site.origin === undefined ? "" : new URL(site.origin).host;
  const lang = site.locale?.replaceAll("_", "-");
  const words = memo(() => head.value.keywords);
  const missing = computed(() => fields.ogImage !== undefined && imageUse(values.value[fields.ogImage]) !== undefined && image.value === null);
  const source = computed(() => (own.value !== undefined ? "Page image" : missing.value ? "Page image missing" : site.image === undefined ? "No image" : "Default image"));
  return (
    <div class="cms-scroll cms-meta-scroll">
      <div class="cms-meta-inner">
        <section class="cms-mock" aria-labelledby="cms-search-mock-title">
          <div class="cms-mock-top"><h3 id="cms-search-mock-title"><LineIcon name="search" size={17} />Search result</h3></div>
          <div class="cms-search-mock">
            <div class="cms-search-domain">
              <span class="cms-preview-mark" aria-hidden="true">{Array.from(site.name)[0] ?? ""}</span>
              <div><b>{site.name}</b><span>{`${host}${readablePath(pathname)}`}</span></div>
            </div>
            <div class="cms-search-title" lang={lang}>{computed(() => head.value.title || "Untitled")}</div>
            <div class="cms-search-description" lang={lang}>{computed(() => head.value.description)}</div>
          </div>
        </section>
        {socialFieldIds(fields).length ? (
          <section class="cms-mock" aria-labelledby="cms-social-mock-title">
            <div class="cms-mock-top"><h3 id="cms-social-mock-title"><LineIcon name="link-2" size={18} />Social share</h3><span class="cms-image-source">{source}</span></div>
            <div class="cms-social-mock">
              <Cover site={site} image={own} />
              <div class="cms-social-text">
                {host ? <div class="cms-card-host">{host}</div> : null}
                <b class="cms-card-title" lang={lang}>{computed(() => head.value.socialTitle || "Untitled")}</b>
                <div class="cms-card-desc" lang={lang}>{computed(() => head.value.socialDescription)}</div>
              </div>
            </div>
          </section>
        ) : null}
        <Show when={computed(() => words.value.length > 0)}>{() => (
          <div class="cms-meta-keywords"><LineIcon name="tag" size={15} /><b>Keywords</b><For each={words} by={(word) => word}>{(word) => <span>{word}</span>}</For></div>
        )}</Show>
        <details class="cms-tag-box">
          <summary><LineIcon name="code-2" size={17} />Generated HTML<span class="cms-spacer" /><LineIcon name="chevron-down" size={15} /></summary>
          <pre tabindex={0} aria-label="Generated HTML">{computed(() => headMarkup(head.value.tags).join("\n"))}</pre>
        </details>
      </div>
    </div>
  );
}

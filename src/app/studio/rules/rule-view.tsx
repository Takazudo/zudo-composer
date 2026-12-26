import { computed, For, getScope, Show, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../../components/icons/line-icon";
import { memo } from "../../../components/reactive";
import { CountBadge } from "../../../components/ui";
import type { ValueControlContext } from "../../../features/content/value-control";
import { Keyed } from "../../../runtime";
import { EntryList, ListScroll } from "../entry-list";
import { entryKey } from "../entry-refs";
import { keepInSight } from "../keep-in-sight";
import { selects } from "../select-link";
import type { StudioState } from "../studio-state";
import { contentHref, ruleHref } from "../studio-route";
import { typeIcon } from "../type-list";
import { namedInWords, type ContentRule, type RuleKind, type RulePlace } from "./content-rules";
import { ruleWords } from "./rule-words";
import { RuleTrial } from "./rule-trial-form";
import "./rules.css";

const FIRST_ROWS = 6;
export const RULE_ICONS: Readonly<Record<RuleKind, LineIconName>> = { list: "list", pages: "files", page: "file-text" };
export const RULE_TEXTS: Readonly<Record<RuleKind, string>> = { list: "Fills a list", pages: "Makes a page from each entry", page: "Shows one entry on a page" };

/** The rail's rows: every rule under the Content type it picks from. */
export function RuleList({ studio }: { studio: StudioState }): Child {
  const list: Ref<HTMLDivElement> = { current: null };
  const listed = memo(() => {
    const query = studio.railFilter.value.trim().toLocaleLowerCase();
    return studio.rules.value.filter((rule) => `${rule.name} ${rule.type.name} ${rule.record.document.name}`.toLocaleLowerCase().includes(query));
  });
  const types = memo(() => [...new Set(listed.value.map((rule) => rule.type.key))]);
  keepInSight(getScope(), list, () => [studio.rule.value?.key, ...listed.value.map((rule) => rule.key)].join("\n"));
  return (
    <div ref={list} class="cms-rail-tree cms-rail-tree--types">
      <Show when={computed(() => types.value.length > 0)} fallback={() => (
        <div class="cms-no-hits"><p>No matching content rules</p>
          <Show when={computed(() => studio.railFilter.value !== "")}>{() => <button type="button" class="cms-text-link" on:click={() => { studio.railFilter.value = ""; }}>Clear filter</button>}</Show></div>
      )}>{() => (
        <For each={types} by={(key) => key}>{(key) => <>
          <h3 class="cms-rule-type">{computed(() => studio.site.index.value?.type(key.value)?.name ?? "")}</h3>
          <For each={computed(() => listed.value.filter((rule) => rule.type.key === key.value))} by={(rule) => rule.key}>{(rule) => <RuleLine studio={studio} rule={rule} />}</For>
        </>}</For>
      )}</Show>
    </div>
  );
}

function RuleLine({ studio, rule }: { studio: StudioState; rule: ReadonlySignal<ContentRule> }): Child {
  const { key } = rule.value;
  const selected = computed(() => studio.rule.value?.key === key);
  return (
    <div class={computed(() => (selected.value ? "cms-type-line cms-type-line--selected" : "cms-type-line"))}>
      <a class="cms-type-row cms-rule-row cms-act" href={ruleHref(key)} title={computed(() => `${rule.value.name} · ${RULE_TEXTS[rule.value.kind]}`)} aria-current={computed(() => (selected.value ? "page" as const : undefined))} on:click={selects(() => studio.openRule(key))}>
        <LineIcon name={computed(() => RULE_ICONS[rule.value.kind])} size={16} /><span>{computed(() => rule.value.name)}</span><small>{computed(() => rule.value.entries.length)}</small>
      </a>
    </div>
  );
}

/** One rule: what it picks, where that goes, and what a change of an Entry would do to it. */
export function RuleView({ studio, context }: { studio: StudioState; context: ValueControlContext }): Child {
  return <>
    <div class="cms-tabs"><h2 class="cms-tabs__title"><LineIcon name="git-fork" />Content rule</h2><span class="cms-spacer" /><span class="cms-locked"><LineIcon name="lock-keyhole" size={14} />Read only</span></div>
    <ListScroll studio={studio}>
      <Show when={computed(() => studio.rule.value !== undefined)} fallback={() => <p class="cms-none">{computed(() => (studio.rules.value.length ? "This rule is no longer in the source code. Choose another one from the list." : "This project has no rules. Its pages name their entries in source code."))}</p>}>{() => (
        <Keyed value={computed(() => studio.rule.value!)} by={(rule) => rule.key}>{(rule) => <Rule studio={studio} context={context} rule={rule} />}</Keyed>
      )}</Show>
    </ListScroll>
  </>;
}

function Rule({ studio, context, rule }: { studio: StudioState; context: ValueControlContext; rule: ReadonlySignal<ContentRule> }): Child {
  const { kind } = rule.value;
  const entries = computed(() => rule.value.entries);
  const places = computed(() => rule.value.places);
  return <>
    <div class="cms-source-note"><LineIcon name="file-code-2" size={19} /><span><b>Managed in source code</b><span>The rule is read-only. The entries it picks can be edited.</span></span></div>
    <Facts studio={studio} rule={rule} />
    <div class="cms-group-title"><h3>{kind === "pages" ? "Pages" : "Where it shows"}</h3><CountBadge count={computed(() => places.value.length)} /></div>
    <Show when={computed(() => places.value.length > 0)} fallback={() => <p class="cms-rule-empty">No page uses this rule yet.</p>}>{() => (
      <div class="cms-rule-places">
        <For each={places} by={(place) => `${place.pathname}\u0000${place.nodeId ?? ""}`}>{(place) => <Place studio={studio} place={place} />}</For>
      </div>
    )}</Show>
    {kind === "pages" ? null : <>
      <div class="cms-group-title"><LineIcon name="list" size={17} /><h3>{kind === "list" ? "In the list now" : "Entry"}</h3><CountBadge count={computed(() => entries.value.length)} /></div>
      <Show when={computed(() => entries.value.length > 0)} fallback={() => <p class="cms-rule-empty">No entry fits this rule now.</p>}>{() => <EntryList studio={studio} type={`rule:${rule.value.key}`} first={FIRST_ROWS} entries={entries} />}</Show>
    </>}
    {kind === "list" ? <RuleTrial studio={studio} context={context} rule={rule} /> : null}
  </>;
}

function Facts({ studio, rule }: { studio: StudioState; rule: ReadonlySignal<ContentRule> }): Child {
  const index = studio.site.index;
  const { record, type, addressField } = rule.value;
  const { mode, composition } = record.document;
  const query = mode.kind === "collection" ? mode.query : null;
  const titleOf = (value: unknown) => index.value?.entry(entryKey(value as Parameters<typeof entryKey>[0]))?.title ?? "";
  const words = computed(() => (query ? ruleWords(query, type, titleOf) : null));
  const layout = studio.site.working.value?.providers.compositions.find((provider) => provider.id === composition.providerId)?.records.find((candidate) => candidate.id === composition.recordId);
  const field = addressField === undefined ? undefined : type.model.document.fields.find((candidate) => candidate.id === addressField)?.label;
  return (
    <dl class="cms-facts cms-rule-facts">
      <div><dt>Content type</dt><dd><a class="cms-text-link cms-act" href={contentHref(type)} on:click={selects(() => studio.openType(type.key))}><LineIcon name={typeIcon(type)} size={15} />{type.name}</a></dd></div>
      {words.value === null ? null : <div><dt>Takes</dt><dd>{computed(() => words.value!.takes)}</dd></div>}
      {words.value?.conditions.length ? <div><dt>Only if</dt><dd><Lines of={() => words.value!.conditions} /></dd></div> : null}
      {words.value?.order.length ? <div><dt>Sorted by</dt><dd><Lines of={() => words.value!.order} /></dd></div> : null}
      {query?.pins.length ? <div><dt>Always first</dt><dd><Lines of={() => query.pins.map(titleOf)} /></dd></div> : null}
      {query && rule.value.kind === "list" ? <div><dt>At most</dt><dd>{`${query.limit} ${query.limit === 1 ? "entry" : "entries"}`}</dd></div> : null}
      {field === undefined ? null : <div><dt>Address from</dt><dd>{field}</dd></div>}
      {layout && namedInWords(layout) ? <div><dt>Shown as</dt><dd>{layout.document.name}</dd></div> : null}
      {namedInWords(record) ? null : <div><dt>Name in code</dt><dd><code>{record.document.name}</code></dd></div>}
    </dl>
  );
}

function Lines({ of }: { of: () => readonly string[] }): Child {
  return <For each={memo(of)} by={(line) => line}>{(line) => <span>{line}</span>}</For>;
}

/** One place the rule fills. Pressing it turns the preview there. */
function Place({ studio, place }: { studio: StudioState; place: ReadonlySignal<RulePlace> }): Child {
  const { pathname, nodeId } = place.value;
  const page = computed(() => studio.site.index.value?.page(pathname));
  const title = computed(() => page.value?.title ?? pathname);
  return (
    <button type="button" class="cms-result" title="Locate in preview" on:click={() => studio.pointOut(nodeId, pathname)}>
      <LineIcon name="scan" size={16} /><b>{title}</b>{nodeId === undefined ? <code>{computed(() => page.value?.address ?? pathname)}</code> : <span>{computed(() => place.value.label)}</span>}
    </button>
  );
}

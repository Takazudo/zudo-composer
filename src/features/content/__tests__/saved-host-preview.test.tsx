import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { signal } from "@takazudo/zfb/zudo-react";
import { fireEvent, render, settle, waitFor } from "../../../test/render";
import type { ProductionProviderIntegration } from "../../../app/provider-integration";
import { afterEach, expect, it, vi } from "vitest";
import { createContentEntryRecord } from "../../../content";
import { SavedHostContentPreview } from "../saved-host-preview";
const mocks=vi.hoisted(()=>({read:vi.fn(),matches:vi.fn(()=>true),integration:{workspace:{id:"proof"},subscribeChanges:vi.fn(()=>()=>{})}}));
vi.mock("../../native-editing/session",()=>({nativeContentRead:mocks.read}));
const integration=mocks.integration as unknown as ProductionProviderIntegration;
vi.mock("../../host-document/protocol",async original=>({...await original<typeof import("../../host-document/protocol")>(),matchesHostDocumentFrame:mocks.matches}));
afterEach(()=>{vi.clearAllMocks();mocks.matches.mockReturnValue(true);});
const entry=createContentEntryRecord("course",{price:"100"},{id:"consultation",timestamp:"2026-08-30T00:00:00.000Z"});
const ref={providerId:"content-filesystem",modelId:entry.modelId,recordId:entry.id};
const context={mode:"saved-page",workspaceId:"proof",revision:"a".repeat(64),entry:ref,record:entry,pack:{packId:"proof",packVersion:"1"},renderer:{id:"host",version:"1",digest:"b".repeat(64)},uses:[{sitemapProviderId:"sitemap-filesystem",sitemapId:"main",pageId:"home",pathname:"/",title:"Home",targets:[]}],unsupported:"Unsupported"};
const identity={workspaceId:"proof",revision:context.revision,pathname:"/",packId:"proof",packVersion:"1",rendererId:"host",rendererVersion:"1",rendererDigest:context.renderer.digest};
const document={identity,content:context,frameId:"frame",html:"",documentUrl:"about:blank",navigation:{url:"/",pathnames:["/"]},targets:[]};
async function opened(){mocks.read.mockImplementation(async op=>op==="content-preview-context"?context:document);const view=render(<SavedHostContentPreview providerId={ref.providerId} entry={entry} saveStatus="saved" integration={integration}/>);await view.findByRole("combobox");return view;}
it("does not choose a route or flush/save; explicit selection carries complete owner and captured revision",async()=>{
 const view=await opened();expect(mocks.read.mock.calls).toEqual([["content-preview-context",{workspaceId:"proof",entry:ref}]]);expect(view.container.querySelector("iframe")).toBeNull();
 fireEvent.change(view.getByRole("combobox"),{target:{value:"0"}});await waitFor(()=>expect(view.container.querySelector("iframe")).not.toBeNull());
 expect(mocks.read.mock.calls[1]).toEqual(["content-document-preview",{workspaceId:"proof",entry:ref,revision:context.revision,sitemapProviderId:"sitemap-filesystem",sitemapId:"main",pageId:"home",pathname:"/"}]);expect(view.getByText(/not the activated release/)).toBeTruthy();
});
it("requires matching frame/source/identity and invalidates on canonical change",async()=>{
 const view=await opened();fireEvent.change(view.getByRole("combobox"),{target:{value:"0"}});await waitFor(()=>expect(view.container.querySelector("iframe")).not.toBeNull());const frame=view.container.querySelector("iframe")!;
 const send=(extra={})=>fireEvent(window,new MessageEvent("message",{source:frame.contentWindow,origin:window.location.origin,data:{protocol:"zudo-host-document-v1",type:"ready",identity,frameId:"frame",visitorUrl:"/",...extra}}));
 send({identity:{...identity,revision:"wrong"}});expect(view.getByRole("status").textContent).toContain("Waiting");mocks.matches.mockReturnValue(false);send();expect(view.getByRole("status").textContent).toContain("Waiting");mocks.matches.mockReturnValue(true);await waitFor(()=>{send();expect(view.getByRole("status").textContent).toBe("Saved snapshot rendered");});
 fireEvent(window,new Event("native-authoring-invalidated"));await settle();expect(view.container.querySelector("iframe")).toBeNull();expect(view.getByRole("alert").textContent).toContain("Refresh");
});
it("dirty input is explicitly excluded and does not issue any save or render request",async()=>{
 mocks.read.mockResolvedValue(context);const view=render(<SavedHostContentPreview providerId={ref.providerId} entry={{...entry,values:{price:"200"}}} saveStatus="dirty" integration={integration}/>);await view.findByRole("combobox");expect(view.getByRole("note").textContent).toContain("not included");expect(mocks.read).toHaveBeenCalledTimes(1);expect(view.getByText(/standalone Mapping fragments are unsupported/)).toBeTruthy();
});
it("ignores stale context completion after an owner switch",async()=>{
 let release!:(value:unknown)=>void;mocks.read.mockReturnValueOnce(new Promise(r=>{release=r;})).mockResolvedValue({...context,entry:{...ref,recordId:"other"},record:{...entry,id:"other"},uses:[]});
 const owner=signal(entry);const view=render(<SavedHostContentPreview providerId={ref.providerId} entry={owner} saveStatus="saved" integration={integration}/>);await waitFor(()=>expect(mocks.read).toHaveBeenCalledTimes(1));owner.value={...entry,id:"other"};await view.findByText(/No saved page/);release(context);await waitFor(()=>expect(view.queryByRole("combobox")).toBeNull());
});
it("refuses foreign rendered identity without displaying the document",async()=>{
 const view=await opened();mocks.read.mockResolvedValue({...document,identity:{...identity,rendererDigest:"foreign"}});fireEvent.change(view.getByRole("combobox"),{target:{value:"0"}});await view.findByRole("alert");expect(view.container.querySelector("iframe")).toBeNull();
});
it("navigation away invalidates rather than displaying an unrelated page as a Content use",async()=>{
 const view=await opened();fireEvent.change(view.getByRole("combobox"),{target:{value:"0"}});await waitFor(()=>expect(view.container.querySelector("iframe")).not.toBeNull());const frame=view.container.querySelector("iframe")!;await waitFor(()=>{fireEvent(window,new MessageEvent("message",{source:frame.contentWindow,origin:window.location.origin,data:{protocol:"zudo-host-document-v1",type:"leaving",identity,frameId:"frame",visitorUrl:"/"}}));expect(view.container.querySelector("iframe")).toBeNull();});expect(view.getByRole("alert").textContent).toContain("left the selected use");
});

it("clears an acknowledged frame on disconnect and does not revive it on same-epoch reconnect",async()=>{
 const view=await opened();fireEvent.change(view.getByRole("combobox"),{target:{value:"0"}});await waitFor(()=>expect(view.container.querySelector("iframe")).not.toBeNull());const frame=view.container.querySelector("iframe")!;
 const send=()=>fireEvent(window,new MessageEvent("message",{source:frame.contentWindow,origin:window.location.origin,data:{protocol:"zudo-host-document-v1",type:"ready",identity,frameId:"frame",visitorUrl:"/"}}));await waitFor(()=>{send();expect(view.getByRole("status").textContent).toBe("Saved snapshot rendered");});
 fireEvent(window,new Event("native-authoring-disconnected"));await settle();expect(view.container.querySelector("iframe")).toBeNull();fireEvent(window,new Event("native-authoring-resumed"));send();await settle();expect(view.container.querySelector("iframe")).toBeNull();expect(mocks.read).toHaveBeenCalledTimes(2);
});

it("keeps long qualified uses intact inside shrinking inspector controls", async () => {
 const longId = "owner-".repeat(60);
 const use = {...context.uses[0], title: "Long page title ".repeat(20), pageId: longId,
  targets: [{fieldLabel: "Shared field", prop: "text", target: {providerId: "files", recordId: longId, nodeId: longId, renderedNodeId: "rendered"}}]};
 const captured = {...context, uses: [use]};
 mocks.read.mockImplementation(async op => op === "content-preview-context" ? captured : {...document, content: captured});
 const style = window.document.createElement("style");
 // jsdom proves the actual cascade and preserved accessible DOM, not pixel geometry.
 style.textContent = readFileSync(resolve(process.cwd(), "src/components/ui/ui.css"), "utf8") + readFileSync(resolve(process.cwd(), "src/features/content/styles.css"), "utf8");
 window.document.head.append(style);
 try {
  const view = render(<div class="sg-content-inspector"><SavedHostContentPreview providerId={ref.providerId} entry={entry} saveStatus="saved" integration={integration} /></div>);
  const select = await view.findByRole("combobox", {name: "Saved affected page"});
  expect(select.textContent).toContain(`${use.title} · / · sitemap-filesystem/main/${longId}`);
  expect(getComputedStyle(view.container.firstElementChild!).gridTemplateColumns).toBe("minmax(0, 1fr)");
  const region = view.getByRole("region", {name: "Saved affected-page preview"});
  expect(getComputedStyle(region).gridTemplateColumns).toBe("minmax(0, 1fr)");
  expect(getComputedStyle(region).overflowWrap).toBe("anywhere");
  expect(getComputedStyle(select).width).toBe("100%");
  expect(getComputedStyle(select.parentElement!).minWidth).toBe("0px");
  expect(getComputedStyle(select.parentElement!.parentElement!).gridTemplateColumns).toBe("minmax(0, 1fr)");
  fireEvent.change(select, {target: {value: "0"}});
  await waitFor(() => expect(view.container.querySelector("iframe")).not.toBeNull());
  expect(view.getByRole("list", {name: "Saved Content affected targets"}).textContent).toBe(`Shared field → files/${longId}/${longId}.text`);
  expect(view.getByText(context.revision).textContent).toBe(context.revision);
  expect(mocks.read.mock.calls[1][1]).toMatchObject({pageId: longId, revision: context.revision});
  expect(view.getByText(/standalone Mapping fragments are unsupported/)).toBeTruthy();
  expect(getComputedStyle(view.container.querySelector("iframe")!).maxWidth).toBe("100%");
 } finally { style.remove(); }
});

it("compares a draft with saved fields and clears the frame on a later input", async () => {
  const local = signal({ ...entry, values: { price: "159" } });
  const draftRevision = "d".repeat(64);
  mocks.read.mockImplementation(async (operation, request) => operation === "content-preview-context" ? context :
    request.draft ? { ...document, identity: { ...identity, revision: draftRevision }, draftRevision, draftTargets: [] } : document);
  const view = render(<SavedHostContentPreview providerId={ref.providerId} entry={local} saveStatus="dirty" integration={integration} />);
  fireEvent.change(await view.findByRole("combobox"), { target: { value: "0" } });
  await view.findByTitle("Saved Content affected page");
  fireEvent.click(view.getByText("Preview draft"));
  await view.findByTitle("Draft Content affected page");
  expect(view.getByText(/no compiled binding/)).toBeTruthy();
  expect(view.queryByText(/Shared field →/)).toBeNull();
  expect(mocks.read.mock.calls[2]![1].draft).toEqual({ generation: entry.generation, values: { price: "159" }, clear: [] });
  fireEvent.click(view.getByText("Show saved"));
  await view.findByTitle("Saved Content affected page");
  fireEvent.click(view.getByText("Preview draft"));
  await view.findByTitle("Draft Content affected page");
  local.value = { ...entry, values: { price: "161" } };
  await settle();
  expect(view.container.querySelector("iframe")).toBeNull();
});

it("auto-opens only the selected sitemap page even when another map reuses the same page ID", async () => {
  const page = context.uses[0]!;
  const shared = { ...context, uses: [{ ...page, sitemapId: "other", pathname: "/other/" }, page] };
  mocks.read.mockImplementation(async op => op === "content-preview-context" ? shared : { ...document, content: shared });
  const view = render(<SavedHostContentPreview page={page} providerId={ref.providerId} entry={entry} saveStatus="saved" integration={integration} />);
  await waitFor(() => expect(view.container.querySelector("iframe")).not.toBeNull());
  expect(mocks.read.mock.calls[1]?.[1]).toMatchObject({ sitemapId: "main", pageId: "home", pathname: "/" });
  expect(view.queryByText(/other/)).toBeNull();
});

it("requires a route choice for multiple generated paths of the same sitemap node", async () => {
  const page = context.uses[0]!;
  mocks.read.mockResolvedValue({ ...context, uses: [page, { ...page, pathname: "/second/" }] });
  const view = render(<SavedHostContentPreview page={page} providerId={ref.providerId} entry={entry} saveStatus="saved" integration={integration} />);
  await settle();
  expect(await view.findByRole("combobox")).toHaveValue("");
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector("iframe")).toBeNull();
});

it("offers explicit choices for a shared root and rejects stale selections", async () => {
  const target = { renderedNodeId: "banner", providerId: "compositions", recordId: "home", nodeId: "banner" };
  const targets = ["price", "title", "price"].map(fieldId => ({ target, fieldId, fieldLabel: fieldId, prop: fieldId }));
  const content = { ...context, uses: [{ ...context.uses[0]!, targets }] };
  const shown = { ...document, content, occurrences: true, targets: [target] };
  mocks.read.mockImplementation(async op => op === "content-preview-context" ? content : shown);
  const onField = vi.fn();
  const view = render(<SavedHostContentPreview providerId={ref.providerId} entry={entry} saveStatus="saved"
    integration={integration} onField={onField} />);
  fireEvent.change(await view.findByRole("combobox"), { target: { value: "0" } });
  await waitFor(() => expect(view.container.querySelector("iframe")).not.toBeNull());
  const frame = view.container.querySelector("iframe")!;
  const body = frame.contentDocument!.body;
  body.innerHTML = '<h1 data-composer-target="banner">Banner</h1>';
  await waitFor(() => {
    fireEvent(window, new MessageEvent("message", { source: frame.contentWindow, origin: window.location.origin,
      data: { protocol: "zudo-host-document-v1", type: "ready", identity, frameId: "frame", visitorUrl: "/" } }));
    expect(view.getByRole("status").textContent).toBe("Saved snapshot rendered");
  });
  fireEvent.click(view.getByText("Editable fields"));
  await settle();
  const picker = body.querySelector("select")!;
  expect([...picker.options].map(option => option.value)).toEqual(["", "price", "title"]);
  expect(onField).not.toHaveBeenCalled();
  fireEvent.change(picker, { target: { value: "title" } });
  expect(onField).toHaveBeenCalledWith("title");
  expect(picker.value).toBe("");
  mocks.matches.mockReturnValue(false);
  fireEvent.change(picker, { target: { value: "price" } });
  expect(onField).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByText("Editable fields"));
  await settle();
  expect(picker.isConnected).toBe(false);
});

import { describe, expect, it, vi } from "vitest";
import { defaultEditorLabels, initializeHostedEditorLocale, resolveEditorLocale } from "../editor-locale";

const editorRoot = () => document.implementation.createHTMLDocument().documentElement;

describe("hosted editor language", () => {
  it.each([
    ["ja", "ja", "下書きを保存", "下書き", "公開…"],
    ["ja-JP", "ja", "下書きを保存", "下書き", "公開…"],
    ["JA-jp", "en", "Save draft", "Drafts", "Publish…"],
    ["jpn", "en", "Save draft", "Drafts", "Publish…"],
    ["en", "en", "Save draft", "Drafts", "Publish…"],
  ])("matches the Team language for a %s browser", (language, lang, save, drafts, review) => {
    const root = editorRoot();
    root.lang = "en";
    const labels = initializeHostedEditorLocale(root, language);
    expect([root.lang, labels.saveDraft, labels.drafts, labels.reviewPublish]).toEqual([lang, save, drafts, review]);
  });

  it.each(["ja-Jpan-JP", "ja-JP-u-ca-japanese", "ja,en;q=0.8", "ja-", "ja_JP", "jargon"])("matches the literal Team prefix for %s", (tag) => {
    expect(resolveEditorLocale(tag)).toBe("ja");
  });

  it.each([undefined, "", "en-US", "fr", "Ja", "jpn-JP", " ja", "en,ja;q=0.8"])("uses English for %s", (tag) => {
    expect(resolveEditorLocale(tag)).toBe("en");
  });

  it("keeps independent editor documents and the host preview separate", () => {
    const japanese = editorRoot(), english = editorRoot();
    const preview = japanese.ownerDocument.createElement("article");
    preview.lang = "fr";
    preview.textContent = "Save draft";
    japanese.ownerDocument.body.append(preview);
    const before = preview.outerHTML;
    const ja = initializeHostedEditorLocale(japanese, "ja-JP");
    const en = initializeHostedEditorLocale(english, "en-GB");
    expect(en).toBe(defaultEditorLabels);
    for (const labels of [en, ja]) {
      expect(Object.isFrozen(labels)).toBe(true);
      expect(Object.isFrozen(labels.openingProblems)).toBe(true);
      expect(Object.isFrozen(labels.openingProblems.storage)).toBe(true);
    }
    expect([japanese.lang, english.lang, preview.outerHTML]).toEqual(["ja", "en", before]);
    expect(ja.openNavigation).toBe("ナビゲーションを開く");
    expect(en.openNavigation).toBe("Open navigation");
    expect(ja.restoreVersion(12)).toBe("第12版を復元");
    expect(en.restoreVersion(12)).toBe("Restore version 12");
    expect(ja.restored(12)).toContain("新しい版");
  });

  it("distinguishes a review from publication and an unknown save outcome from a refusal", () => {
    for (const tag of ["en", "ja"]) {
      const labels = initializeHostedEditorLocale(editorRoot(), tag);
      expect(labels.reviewPublish).toBe(`${labels.publish}…`);
      expect(labels.draftsHelp(false)).toContain(tag === "ja" ? "管理者" : "an admin");
      expect(labels.draftsHelp(true)).not.toContain(tag === "ja" ? "管理者" : "an admin");
      expect(labels.saveUnconfirmed).toContain(tag === "ja" ? "コピー" : "copy");
      expect(labels.saveUnconfirmed).not.toBe(labels.saveFailed);
      expect(labels.publishConflict).toContain(tag === "ja" ? "公開しませんでした" : "nothing was published");
      expect(labels.mine).not.toBe(labels.theirs);
      expect(labels.conflictHelp(1)).not.toBe(labels.conflictHelp(2));
    }
  });
});

const boot = vi.hoisted(() => ({
  live: vi.fn(), visitor: vi.fn(), preview: vi.fn(), editor: vi.fn(), isLive: vi.fn(),
}));
vi.mock("../open-editor", () => ({ openEditor: boot.editor }));
vi.mock("../../features/delivery/live-page-protocol", () => ({ isLivePageFrame: boot.isLive }));
vi.mock("../../features/delivery/visitor-entry", () => ({ mountLivePage: boot.live, mountSitePreview: boot.visitor }));
vi.mock("../../features/composer/active-pack", () => ({ activeComponentProvider: { pack: {} } }));
vi.mock("../../features/composer/preview/preview-entry", () => ({ mountComposerPreview: boot.preview }));
vi.mock("../../theme/theme", () => ({ bootstrapTheme: vi.fn(), createThemeController: vi.fn() }));
vi.mock("../../hosted-authoring/app/theme-cookie", () => ({ shareTheme: vi.fn() }));
vi.mock("../../hosted-authoring/app/ahead", () => ({ askAhead: vi.fn() }));
vi.mock("../../hosted-authoring/app/bootstrap", () => ({ createHostedAuthoringIntegration: async () => ({}) }));

describe("hosted entry routing", () => {
  it.each([
    ["/content", "editor", "ja-JP"], ["/assets", "editor", "ja"], ["/content", "editor", "JA-jp"],
    ["/site/about", "visitor", "ja"], ["/website-preview", "visitor", "ja"],
    ["/composer/preview", "preview", "ja"], ["/content", "live", "ja"],
  ] satisfies [string, "editor" | "visitor" | "preview" | "live", string][])("sets the language only for editor documents (%s, %s, %s)", async (path, mode, tag) => {
    vi.resetModules();
    vi.clearAllMocks();
    boot.isLive.mockReturnValue(mode === "live");
    const original = document.documentElement.getAttribute("lang");
    const url = location.href;
    const state = history.state;
    const language = vi.spyOn(navigator, "language", "get").mockReturnValue(tag);
    const root = document.createElement("div");
    root.id = "app";
    document.body.append(root);
    try {
      document.documentElement.lang = "fr";
      history.replaceState(null, "", path);
      await import("../../hosted-authoring/app/main");
      await vi.waitFor(() => expect(boot[mode]).toHaveBeenCalledOnce());
      if (mode === "editor") {
        const english = tag === "JA-jp";
        expect(document.documentElement.lang).toBe(english ? "en" : "ja");
        expect(boot.editor).toHaveBeenCalledWith({ root, labels: expect.objectContaining({ retry: english ? "Try again" : "再試行" }) }, expect.any(Function));
      } else {
        expect(document.documentElement.lang).toBe("fr");
        expect(boot.editor).not.toHaveBeenCalled();
      }
    } finally {
      root.remove();
      language.mockRestore();
      history.replaceState(state, "", url);
      if (original === null) document.documentElement.removeAttribute("lang");
      else document.documentElement.lang = original;
    }
  });
});

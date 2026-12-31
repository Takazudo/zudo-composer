import { describe, expect, it } from "vitest";
import { initializeHostedEditorLocale, resolveEditorLocale } from "../editor-locale";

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

function openingProblem(title: string, text: string) {
  return Object.freeze({ title, text });
}

/** Only editor chrome belongs here. Entry data, field names and host diagnostics stay as supplied. */
const en = {
  opening: "Opening the project…",
  openingFailed: "The editor could not be opened",
  partFailed: "Part of the editor did not load. Check your connection, then try again.",
  startFailed: "The editor did not start. Reload this page to try again.",
  reload: "Reload this page to try again.",
  readFailed: "The project could not be read.",
  openFreshCopy: "Open a fresh copy",
  freshCopyHelp: "A fresh copy starts from the site as its source defines it. The current data is kept.",
  freshCopyFailed: "A fresh copy could not be opened.",
  openingProblems: Object.freeze({
    absent: openingProblem("There is no site to edit yet", "The site of this project has not been generated. Generate it from its source, then try again."),
    invalid: openingProblem("The site could not be opened", "What its source generated has an error. Fix the source, generate the site again, then try again."),
    storage: openingProblem("The project could not be opened", "Its data could not be read. Everything saved so far is still there."),
  }),
  retry: "Try again",
  openNavigation: "Open navigation",
  collapseSidebar: "Collapse sidebar",
  content: "Content",
  contentTypes: "Content types",
  filterContentTypes: "Filter content types",
  clearFilter: "Clear filter",
  assets: "Assets",
  cancel: "Cancel",
  close: "Close",
  saveDraft: "Save draft",
  saving: "Saving…",
  unsaved: "Unsaved",
  unconfirmed: "Unconfirmed",
  draftSaved: "Draft saved",
  saved: "Saved",
  published: "Published",
  unpublished: "Unpublished",
  saveFailed: "The draft could not be saved.",
  saveUnconfirmed: "Keep a copy of your edits. Reload to check whether the draft was saved.",
  conflict: "Changed in two places",
  keepEditing: "Keep editing",
  mine: "Your text",
  theirs: "Saved elsewhere",
  conflictHelp: (count: number): string => count === 1
    ? "This field was saved elsewhere while you were editing it. Choose the value to keep."
    : "These fields were saved elsewhere while you were editing them. Choose the values to keep.",
  drafts: "Drafts",
  noDrafts: "No saved drafts yet.",
  draftsHelp: (canPublish: boolean) => `Saved in the CMS for everyone on the team. The published content stays as it is until ${canPublish ? "you publish" : "an admin publishes"} these changes.`,
  reviewPublish: "Publish…",
  publish: "Publish",
  adminOnly: "Only admins can publish",
  comparing: "Comparing with the published content…",
  alreadyPublished: "Everything saved is published already.",
  publishConflict: "Something changed since this list was made, so nothing was published. Check the list again.",
  publishRefused: "The site refuses this content, so nothing was published.",
  publishSuccess: "Published to the CMS",
  history: "History",
  historyUnavailable: "The history is unavailable.",
  current: "Current",
  compare: "Compare",
  restore: "Restore",
  compareVersion: (sequence: number) => `Compare version ${sequence}`,
  restoreVersion: (sequence: number) => `Restore version ${sequence}`,
  restored: (sequence: number) => `Version ${sequence} is restored as a new version.`,
};

export type EditorLabels = Readonly<typeof en>;
export const defaultEditorLabels: EditorLabels = Object.freeze(en);

const ja: EditorLabels = {
  opening: "プロジェクトを開いています…",
  openingFailed: "エディターを開けませんでした",
  partFailed: "エディターの一部を読み込めませんでした。接続を確認してから、もう一度お試しください。",
  startFailed: "エディターを起動できませんでした。ページを再読み込みしてください。",
  reload: "ページを再読み込みして、もう一度お試しください。",
  readFailed: "プロジェクトを読み込めませんでした。",
  openFreshCopy: "新しいコピーを開く",
  freshCopyHelp: "ソースで定義された初期状態のサイトを新しいコピーとして開きます。現在のデータは保持されます。",
  freshCopyFailed: "新しいコピーを開けませんでした。",
  openingProblems: Object.freeze({
    absent: openingProblem("編集するサイトがまだありません", "このプロジェクトのソースからサイトを生成してから、もう一度お試しください。"),
    invalid: openingProblem("サイトを開けませんでした", "生成されたサイトにエラーがあります。ソースを修正してサイトを再生成してから、もう一度お試しください。"),
    storage: openingProblem("プロジェクトを開けませんでした", "データを読み込めませんでした。これまで保存した内容は残っています。"),
  }),
  retry: "再試行",
  openNavigation: "ナビゲーションを開く",
  collapseSidebar: "サイドバーを閉じる",
  content: "コンテンツ",
  contentTypes: "コンテンツの種類",
  filterContentTypes: "コンテンツの種類を絞り込む",
  clearFilter: "絞り込みを解除",
  assets: "アセット",
  cancel: "キャンセル",
  close: "閉じる",
  saveDraft: "下書きを保存",
  saving: "保存中…",
  unsaved: "未保存",
  unconfirmed: "保存結果を確認できません",
  draftSaved: "下書きを保存しました",
  saved: "保存済み",
  published: "公開中",
  unpublished: "非公開",
  saveFailed: "下書きを保存できませんでした。",
  saveUnconfirmed: "編集内容をコピーしてから再読み込みし、下書きが保存されたか確認してください。",
  conflict: "同じ項目が別の場所でも変更されました",
  keepEditing: "編集を続ける",
  mine: "自分の入力内容",
  theirs: "別の場所で保存された内容",
  conflictHelp: (count) => `編集中に${count}件の項目が別の場所で保存されました。残す内容を選んでください。`,
  drafts: "下書き",
  noDrafts: "保存済みの下書きはありません。",
  draftsHelp: (canPublish) => `CMS に保存した下書きはチーム全員で共有します。${canPublish ? "変更を公開する" : "管理者が変更を公開する"}まで、公開中の内容は変わりません。`,
  reviewPublish: "公開…",
  publish: "公開",
  adminOnly: "公開できるのは管理者だけです",
  comparing: "公開中の内容と比較しています…",
  alreadyPublished: "保存した内容はすべて公開済みです。",
  publishConflict: "一覧の作成後に変更があったため、公開しませんでした。一覧を再確認してください。",
  publishRefused: "サイトの条件を満たしていないため、公開しませんでした。",
  publishSuccess: "CMS に公開しました",
  history: "履歴",
  historyUnavailable: "履歴を取得できませんでした。",
  current: "現在の版",
  compare: "比較",
  restore: "復元",
  compareVersion: (sequence) => `第${sequence}版と比較`,
  restoreVersion: (sequence) => `第${sequence}版を復元`,
  restored: (sequence) => `第${sequence}版の内容を新しい版として復元しました。`,
};

const japaneseEditorLabels = Object.freeze(ja);

export type EditorLocale = "en" | "ja";

/**
 * Match the Team host's case-sensitive "ja" prefix on the browser's primary language.
 * Use navigator.language as supplied. Canonicalization would also match "JA-jp" and "jpn".
 */
export function resolveEditorLocale(language?: string): EditorLocale {
  return language?.startsWith("ja") ? "ja" : "en";
}

/** Call only for the hosted editor document, before rendering the opening screen. */
export function initializeHostedEditorLocale(root: HTMLElement, language?: string): EditorLabels {
  const locale = resolveEditorLocale(language);
  root.lang = locale;
  return locale === "ja" ? japaneseEditorLabels : defaultEditorLabels;
}

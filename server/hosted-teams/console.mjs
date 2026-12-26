import { a as googleCallback, c as googleStatus, o as googleEnabled, s as googleStart } from "./chunks/google-D5W2aXoo.mjs";
import { C as sameOrigin, E as validProjectId, S as safeReturnPath, b as normalizeEmail, f as resolveIdentity, i as issueLoginCode, m as signOut, o as redeemCode, v as PRIVATE_HEADERS, w as seeOther } from "./chunks/codes-B4SNil7B.mjs";
import { S as revokeConnection, b as readCapped, d as TOO_LARGE, h as listConnections } from "./chunks/oauth-B8UfYVpM.mjs";
import { _ as revokeMember, a as cancelInvitation, c as invite, d as listProjects, f as projectRole, g as resendInvitation, i as canCreateProject, l as listInvitations, o as changeRole, p as readAudit, s as createProject, u as listMembers, v as updateProfile } from "./chunks/registry-BwPTfFbO.mjs";
// src/hosted-teams/console/labels.ts
var teamsConsoleLabels = {
	productName: "Composer",
	skipToContent: "Skip to content",
	mainNavigation: "Main",
	projectNavigation: "Project",
	projects: "Projects",
	settings: "Settings",
	signOut: "Sign out",
	members: "Members",
	audit: "Audit log",
	back: "Back to projects",
	openEditor: "Open editor",
	errorSummaryTitle: "There is a problem",
	noticeTitle: "Done",
	signInTitle: "Sign in",
	signInIntro: "Enter your email address. If it belongs to a member, we send a one-time sign-in code.",
	email: "Email address",
	emailHint: "The address your invitation was sent to.",
	sendCode: "Send sign-in code",
	codeTitle: "Enter your code",
	codeIntro: "Paste the code from your sign-in or invitation email. Codes work once and expire after 15 minutes.",
	code: "Code",
	codeHint: "32 letters and digits.",
	verifyCode: "Sign in with code",
	codeSent: "If that address can sign in, a code is on its way. Check your inbox, then enter the code below.",
	codeInvalid: "That code is invalid or expired. Request a new code.",
	emailInvalid: "Enter a valid email address.",
	or: "or",
	signInWithGoogle: "Sign in with Google",
	googleFailed: "Google sign-in did not complete. Use a code, or connect Google in Settings first.",
	dashboardTitle: "Projects",
	dashboardIntro: "Projects you belong to and your role in each.",
	noProjects: "You do not belong to any project yet.",
	projectName: "Project name",
	projectId: "Project id",
	projectIdHint: "Lowercase letters, digits and hyphens, up to 63 characters. It cannot change later.",
	role: "Role",
	actions: "Actions",
	createProjectTitle: "Create a project",
	createProject: "Create project",
	projectInvalid: "Enter a project id of lowercase letters, digits and hyphens, and a name of 1–80 characters.",
	projectConflict: "A project with that id already exists.",
	projectCreated: "Project created. You are its admin.",
	joined: "You joined the project.",
	signedIn: "You are signed in.",
	roleAdmin: "Admin",
	roleMember: "Member",
	roleRevoked: "Revoked",
	settingsTitle: "Settings",
	profileTitle: "Profile",
	displayName: "Display name",
	displayNameHint: "1–80 characters. Other members see this name.",
	saveProfile: "Save profile",
	profileInvalid: "Enter a display name of 1–80 characters.",
	profileSaved: "Profile saved.",
	googleTitle: "Google sign-in",
	googleConnected: "Your Google account is connected. You can sign in with Google.",
	googleAvailable: "Connect Google to sign in without a code. The Google address must match your email address.",
	connectGoogle: "Connect Google",
	googleConnectedNotice: "Google connected.",
	connectedAppsTitle: "Connected apps",
	connectedAppsEmpty: "No apps are connected.",
	appName: "App",
	appProject: "Project",
	appScopes: "Access",
	appLastUsed: "Last used",
	appExpires: "Expires",
	revokeApp: "Disconnect",
	never: "Never",
	appRevoked: "App disconnected. Its tokens no longer work.",
	scopeNames: {
		read: "Read",
		propose: "Propose",
		publish: "Publish"
	},
	scopeDescriptions: {
		read: "Read published Content and the drafts members can see",
		propose: "Propose field changes for a person to review; nothing is saved until a member applies it",
		publish: "Publish changes a member has reviewed"
	},
	consentTitle: "Connect an app",
	consentIntro: "{client} asks to act as {name} ({email}) in the project {project} for up to 30 days. It renews its access on its own until then. You can disconnect it at any time under Settings, Connected apps.",
	consentResource: "Resource",
	consentChoose: "Choose what to allow",
	consentNothingSelected: "Select at least one listed permission, or choose Deny.",
	consentAllow: "Allow selected",
	consentDeny: "Deny",
	signOutTitle: "Sign out",
	signOutIntro: "End this session on this browser.",
	membersTitle: "Members",
	membersIntro: "Everyone with access to this project. Revoking ends their access at once.",
	name: "Name",
	google: "Google",
	yes: "Connected",
	no: "Not connected",
	you: "(you)",
	changeRole: "Change role",
	roleFor: "Role for {name}",
	revoke: "Revoke",
	inviteTitle: "Invite a member",
	inviteIntro: "New people join as members. The invitation code expires after 15 minutes.",
	invite: "Send invitation",
	invitationsTitle: "Invitations",
	noInvitations: "No invitations in the past 30 days.",
	status: "Status",
	issuedBy: "Issued by",
	expires: "Expires",
	delivery: "Delivery",
	statusPending: "Pending",
	statusAccepted: "Accepted",
	statusCancelled: "Cancelled",
	statusExpired: "Expired",
	handoffAccepted: "Handed to mail",
	handoffRejected: "Rejected",
	handoffUnconfirmed: "Unconfirmed",
	resend: "Resend",
	cancelInvitation: "Cancel",
	invitationFor: "invitation for {email}",
	invited: "Invitation sent.",
	resent: "Invitation resent.",
	cancelled: "Invitation cancelled.",
	roleChanged: "Role changed.",
	revoked: "Access revoked.",
	inviteInvalid: "Enter a valid email address of up to 254 characters.",
	inviteConflict: "That person is already an active member.",
	tooSoon: "An invitation was issued less than a minute ago. Wait a minute, then use Resend.",
	stale: "This changed in the meantime. Review the current list and try again.",
	lastAdmin: "A project needs at least one admin. Promote another member first.",
	deliveryRejected: "The mail service rejected the message before sending. Wait a minute before resending.",
	deliveryUnconfirmed: "Delivery could not be confirmed. The code may still arrive. Wait a minute before resending.",
	revokeTitle: "Revoke access",
	revokeIntro: "{name} ({email}) loses access to {project} immediately, and their connected apps for this project are disconnected. They can return only through a new invitation.",
	confirmRevoke: "Revoke access",
	keepAccess: "Keep access",
	auditTitle: "Audit log",
	auditIntro: "Team changes for this project, newest first.",
	noAudit: "No entries yet.",
	when: "When",
	actor: "Actor",
	subject: "Subject",
	event: "Event",
	older: "Older entries",
	newest: "Newest entries",
	events: {
		"project-created": "Project created",
		"installation-bootstrap": "Installation enrolled",
		"invitation-issued": "Invitation issued",
		"invitation-resent": "Invitation resent",
		"invitation-cancelled": "Invitation cancelled",
		"invitation-accepted": "Invitation accepted",
		"role-admin": "Role set to admin",
		"role-member": "Role set to member",
		"role-revoked": "Access revoked",
		"app-grants-revoked": "Connected apps disconnected",
		"client-grant": "App connected",
		"token-revoked": "App disconnected",
		"code-reuse-revoked": "App disconnected: code reused",
		"refresh-reuse-revoked": "App disconnected: refresh token reused",
		"read-credential-issued": "Read credential issued",
		"read-credential-revoked": "Read credential revoked"
	},
	forbiddenTitle: "Admins only",
	forbiddenIntro: "Only an admin of this project can open this page.",
	notFoundTitle: "Not found",
	notFoundIntro: "This page does not exist, or you do not have access to it."
};
var teamsConsoleLabelsJa = {
	productName: "Composer",
	skipToContent: "本文へ移動",
	mainNavigation: "メイン",
	projectNavigation: "プロジェクト",
	projects: "プロジェクト",
	settings: "設定",
	signOut: "サインアウト",
	members: "メンバー",
	audit: "監査ログ",
	back: "プロジェクト一覧へ戻る",
	openEditor: "エディターを開く",
	errorSummaryTitle: "入力内容を確認してください",
	noticeTitle: "完了",
	signInTitle: "サインイン",
	signInIntro: "メールアドレスを入力してください。メンバーのアドレスであれば、1回限りのサインインコードを送信します。",
	email: "メールアドレス",
	emailHint: "招待メールを受け取ったアドレスです。",
	sendCode: "サインインコードを送信",
	codeTitle: "コードを入力",
	codeIntro: "サインインまたは招待のメールに記載されたコードを貼り付けてください。コードは1回限り有効で、15分で失効します。",
	code: "コード",
	codeHint: "英数字32文字です。",
	verifyCode: "コードでサインイン",
	codeSent: "サインインできるアドレスであれば、コードを送信しました。受信箱を確認し、下にコードを入力してください。",
	codeInvalid: "コードが無効か、有効期限が切れています。新しいコードを請求してください。",
	emailInvalid: "有効なメールアドレスを入力してください。",
	or: "または",
	signInWithGoogle: "Googleでサインイン",
	googleFailed: "Googleでのサインインを完了できませんでした。コードを使うか、先に設定でGoogleを接続してください。",
	dashboardTitle: "プロジェクト",
	dashboardIntro: "参加しているプロジェクトと、それぞれのロールです。",
	noProjects: "まだどのプロジェクトにも参加していません。",
	projectName: "プロジェクト名",
	projectId: "プロジェクトID",
	projectIdHint: "英小文字・数字・ハイフンで63文字まで。後から変更できません。",
	role: "ロール",
	actions: "操作",
	createProjectTitle: "プロジェクトを作成",
	createProject: "プロジェクトを作成",
	projectInvalid: "英小文字・数字・ハイフンのプロジェクトIDと、1〜80文字の名前を入力してください。",
	projectConflict: "そのIDのプロジェクトはすでに存在します。",
	projectCreated: "プロジェクトを作成しました。あなたが管理者です。",
	joined: "プロジェクトに参加しました。",
	signedIn: "サインインしました。",
	roleAdmin: "管理者",
	roleMember: "メンバー",
	roleRevoked: "取り消し済み",
	settingsTitle: "設定",
	profileTitle: "プロフィール",
	displayName: "表示名",
	displayNameHint: "1〜80文字。ほかのメンバーに表示されます。",
	saveProfile: "プロフィールを保存",
	profileInvalid: "1〜80文字の表示名を入力してください。",
	profileSaved: "プロフィールを保存しました。",
	googleTitle: "Googleでのサインイン",
	googleConnected: "Googleアカウントが接続されています。Googleでサインインできます。",
	googleAvailable: "Googleを接続すると、コードなしでサインインできます。Googleのアドレスはメールアドレスと一致している必要があります。",
	connectGoogle: "Googleを接続",
	googleConnectedNotice: "Googleを接続しました。",
	connectedAppsTitle: "接続済みアプリ",
	connectedAppsEmpty: "接続済みのアプリはありません。",
	appName: "アプリ",
	appProject: "プロジェクト",
	appScopes: "アクセス",
	appLastUsed: "最終使用",
	appExpires: "有効期限",
	revokeApp: "接続を解除",
	never: "なし",
	appRevoked: "アプリの接続を解除しました。そのトークンはもう使えません。",
	scopeNames: {
		read: "読み取り",
		propose: "提案",
		publish: "公開"
	},
	scopeDescriptions: {
		read: "公開済みのContentと、メンバーが見られる下書きを読み取ります",
		propose: "人が確認するためのフィールド変更を提案します。メンバーが適用するまで何も保存されません",
		publish: "メンバーが確認した変更を公開します"
	},
	consentTitle: "アプリの接続",
	consentIntro: "{client} が、プロジェクト {project} で {name}（{email}）として最長30日間操作することを求めています。その間、アクセスは自動で更新されます。接続はいつでも「設定」の「接続済みアプリ」から解除できます。",
	consentResource: "リソース",
	consentChoose: "許可する内容を選んでください",
	consentNothingSelected: "一覧から1つ以上選ぶか、「拒否」を選んでください。",
	consentAllow: "選択した内容を許可",
	consentDeny: "拒否",
	signOutTitle: "サインアウト",
	signOutIntro: "このブラウザーのセッションを終了します。",
	membersTitle: "メンバー",
	membersIntro: "このプロジェクトにアクセスできる人です。取り消すと直ちにアクセスできなくなります。",
	name: "名前",
	google: "Google",
	yes: "接続済み",
	no: "未接続",
	you: "(あなた)",
	changeRole: "ロールを変更",
	roleFor: "{name}のロール",
	revoke: "取り消す",
	inviteTitle: "メンバーを招待",
	inviteIntro: "新しい人はメンバーとして参加します。招待コードは15分で失効します。",
	invite: "招待を送信",
	invitationsTitle: "招待",
	noInvitations: "過去30日間の招待はありません。",
	status: "状態",
	issuedBy: "発行者",
	expires: "有効期限",
	delivery: "配信",
	statusPending: "保留中",
	statusAccepted: "承諾済み",
	statusCancelled: "キャンセル済み",
	statusExpired: "期限切れ",
	handoffAccepted: "メールに引き渡し済み",
	handoffRejected: "拒否",
	handoffUnconfirmed: "未確認",
	resend: "再送信",
	cancelInvitation: "キャンセル",
	invitationFor: "{email}への招待",
	invited: "招待を送信しました。",
	resent: "招待を再送信しました。",
	cancelled: "招待をキャンセルしました。",
	roleChanged: "ロールを変更しました。",
	revoked: "アクセスを取り消しました。",
	inviteInvalid: "254文字以内の有効なメールアドレスを入力してください。",
	inviteConflict: "その人はすでに有効なメンバーです。",
	tooSoon: "1分以内に招待が発行されています。1分待ってから再送信してください。",
	stale: "その間に内容が変わりました。現在の一覧を確認してから、もう一度お試しください。",
	lastAdmin: "プロジェクトには管理者が1人以上必要です。先にほかのメンバーを管理者にしてください。",
	deliveryRejected: "メールサービスが送信前にメッセージを拒否しました。1分待ってから再送信してください。",
	deliveryUnconfirmed: "配信を確認できませんでした。コードが届く可能性があります。1分待ってから再送信してください。",
	revokeTitle: "アクセスを取り消す",
	revokeIntro: "{name}({email})は直ちに{project}にアクセスできなくなり、このプロジェクトの接続済みアプリも解除されます。戻るには新しい招待が必要です。",
	confirmRevoke: "アクセスを取り消す",
	keepAccess: "取り消さない",
	auditTitle: "監査ログ",
	auditIntro: "このプロジェクトのチームの変更です。新しい順に表示します。",
	noAudit: "まだ記録はありません。",
	when: "日時",
	actor: "実行者",
	subject: "対象",
	event: "イベント",
	older: "古い記録",
	newest: "最新の記録",
	events: {
		"project-created": "プロジェクト作成",
		"installation-bootstrap": "インストールの登録",
		"invitation-issued": "招待の発行",
		"invitation-resent": "招待の再送信",
		"invitation-cancelled": "招待のキャンセル",
		"invitation-accepted": "招待の承諾",
		"role-admin": "管理者に変更",
		"role-member": "メンバーに変更",
		"role-revoked": "アクセスの取り消し",
		"app-grants-revoked": "接続済みアプリの解除",
		"client-grant": "アプリの接続",
		"token-revoked": "アプリの接続解除",
		"code-reuse-revoked": "アプリの接続解除（コードの再使用）",
		"refresh-reuse-revoked": "アプリの接続解除（リフレッシュトークンの再使用）",
		"read-credential-issued": "読み取り用認証情報の発行",
		"read-credential-revoked": "読み取り用認証情報の取り消し"
	},
	forbiddenTitle: "管理者専用",
	forbiddenIntro: "このページを開けるのは、このプロジェクトの管理者だけです。",
	notFoundTitle: "見つかりません",
	notFoundIntro: "このページは存在しないか、アクセスする権限がありません。"
};
function consoleLabels(locale = "en", overrides = {}) {
	const base = locale === "ja" ? teamsConsoleLabelsJa : teamsConsoleLabels;
	return {
		...base,
		...overrides,
		events: {
			...base.events,
			...overrides.events
		}
	};
}
/** Replace `{key}` placeholders. Values are plain strings; the views escape the result. */
function fill(template, values) {
	return template.replace(/\{(\w+)\}/g, (match, key) => key in values ? values[key] : match);
}
// src/hosted-teams/console/html.ts
var ESCAPES = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	"\"": "&quot;",
	"'": "&#39;",
	"`": "&#96;"
};
/** Escape text for an HTML text node or a double- or single-quoted attribute value. */
function escapeHtml(value) {
	return String(value).replace(/[&<>"'`]/g, (character) => ESCAPES[character]);
}
var TRUSTED = Symbol("zudo-composer.safe-html");
/** Markup built by `html`. Only `html` can create one, so a SafeHtml never holds unescaped input. */
var SafeHtml = class SafeHtml {
	[TRUSTED] = true;
	#value;
	constructor(value) {
		this.#value = value;
	}
	toString() {
		return this.#value;
	}
	/** @internal */
	static fromTemplate(value) {
		return new SafeHtml(value);
	}
};
function render(value) {
	if (value === null || value === void 0 || value === false || value === true) return "";
	if (Array.isArray(value)) return value.map(render).join("");
	if (value instanceof SafeHtml) return value.toString();
	return escapeHtml(value);
}
/**
* Tagged template: `html\`<p class="x">${name}</p>\``. Interpolations are escaped; `null`, `undefined` and booleans
* render nothing, so `${condition && html\`…\`}` is safe. Never interpolate into a tag or attribute name, an unquoted
* attribute, a URL attribute without checking the scheme, or a `<script>`/`<style>` body.
*/
function html(strings, ...values) {
	let out = strings[0];
	for (let index = 0; index < values.length; index += 1) out += render(values[index]) + strings[index + 1];
	return SafeHtml.fromTemplate(out);
}
// src/hosted-teams/console/views.ts
function formatTime(seconds) {
	if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
	const iso = (/* @__PURE__ */ new Date(seconds * 1e3)).toISOString();
	return html`<time datetime="${iso}">${iso.slice(0, 16).replace("T", " ")} UTC</time>`;
}
function roleLabel(role, labels) {
	return role === "admin" ? labels.roleAdmin : role === "member" ? labels.roleMember : labels.roleRevoked;
}
/** The focused error summary: the heading takes focus on load (autofocus, no script) and each item links to its field. */
function errorSummary(errors, labels) {
	if (!errors.length) return null;
	return html`<div class="zc-teams-alert zc-teams-alert--error" role="alert" aria-labelledby="error-summary-title">
<h2 id="error-summary-title" class="zc-teams-alert__title" tabindex="-1" autofocus>${labels.errorSummaryTitle}</h2>
<ul class="zc-teams-alert__list">${errors.map((error) => html`<li>${error.field ? html`<a href="#${error.field}">${error.message}</a>` : error.message}</li>`)}</ul>
</div>`;
}
function notice(text, labels) {
	if (!text) return null;
	return html`<div class="zc-teams-alert zc-teams-alert--notice" role="status"><p class="zc-teams-alert__title">${labels.noticeTitle}</p><p>${text}</p></div>`;
}
function fieldError(errors, id) {
	return errors.find((error) => error.field === id);
}
function field(options, errors) {
	const error = fieldError(errors, options.id);
	const described = [options.hint && `${options.id}-hint`, error && `${options.id}-error`].filter(Boolean).join(" ");
	return html`<div class="zc-teams-field${error ? " zc-teams-field--invalid" : ""}">
<label class="zc-teams-field__label" for="${options.id}">${options.label}</label>
${options.hint && html`<p class="zc-teams-field__hint" id="${options.id}-hint">${options.hint}</p>`}
${error && html`<p class="zc-teams-field__error" id="${options.id}-error">${error.message}</p>`}
<input class="zc-teams-input" id="${options.id}" name="${options.name}" type="${options.type ?? "text"}" value="${options.value ?? ""}"${described ? html` aria-describedby="${described}"` : null}${error ? html` aria-invalid="true"` : null}${options.autocomplete ? html` autocomplete="${options.autocomplete}"` : null}${options.required ? html` required` : null}${options.inputmode ? html` inputmode="${options.inputmode}"` : null}${options.pattern ? html` pattern="${options.pattern}"` : null}${options.maxlength ? html` maxlength="${String(options.maxlength)}"` : null}${options.spellcheck === false ? html` spellcheck="false"` : null}>
</div>`;
}
function documentView(props, context) {
	const { labels } = context;
	const current = (nav) => props.nav === nav ? html` aria-current="page"` : null;
	return html`<!doctype html>
<html lang="${context.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${props.title} · ${labels.productName}</title>
<link rel="stylesheet" href="${context.stylesheetHref}">
</head>
<body class="zc-teams">
<a class="zc-teams-skip" href="#main">${labels.skipToContent}</a>
<header class="zc-teams-header">
<div class="zc-teams-header__inner">
<span class="zc-teams-brand">${labels.productName}</span>
${props.viewer && html`<nav class="zc-teams-nav" aria-label="${labels.mainNavigation}">
<a class="zc-teams-nav__link" href="${context.href("/")}"${current("projects")}>${labels.projects}</a>
<a class="zc-teams-nav__link" href="${context.href("/settings")}"${current("settings")}>${labels.settings}</a>
</nav>
<form class="zc-teams-header__signout" method="post" action="${context.href("/signout")}"><button class="zc-button zc-button--quiet" type="submit">${labels.signOut}</button></form>`}
</div>
</header>
<main id="main" class="zc-teams-main" tabindex="-1">
${props.body}
</main>
</body>
</html>
`;
}
var backField = (back) => back ? html`<input type="hidden" name="back" value="${back}">` : null;
function signIn(props, { labels, href }) {
	return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${labels.signInTitle}</h1>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
${props.sent && html`<div class="zc-teams-alert zc-teams-alert--notice" role="status"><p>${labels.codeSent}</p></div>`}
<section class="zc-teams-card" aria-labelledby="request-title">
<h2 class="zc-teams-card__title" id="request-title">${labels.signInTitle}</h2>
<p class="zc-teams-card__intro">${labels.signInIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/code")}" novalidate>
${backField(props.back)}
${field({
		id: "email",
		name: "email",
		label: labels.email,
		hint: labels.emailHint,
		type: "email",
		value: props.values.email,
		autocomplete: "email",
		required: true,
		maxlength: 254,
		spellcheck: false
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${props.sent ? "" : " zc-button--primary"}" type="submit">${labels.sendCode}</button></div>
</form>
${props.google && html`<p class="zc-teams-divider"><span>${labels.or}</span></p>
<form class="zc-teams-form" method="post" action="${href("/signin/google")}">${backField(props.back)}<div class="zc-teams-actions"><button class="zc-button" type="submit">${labels.signInWithGoogle}</button></div></form>`}
</section>
<section class="zc-teams-card" aria-labelledby="code-title">
<h2 class="zc-teams-card__title" id="code-title">${labels.codeTitle}</h2>
<p class="zc-teams-card__intro">${labels.codeIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/verify")}" novalidate>
${backField(props.back)}
${field({
		id: "code",
		name: "code",
		label: labels.code,
		hint: labels.codeHint,
		autocomplete: "one-time-code",
		required: true,
		maxlength: 64,
		spellcheck: false
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${props.sent ? " zc-button--primary" : ""}" type="submit">${labels.verifyCode}</button></div>
</form>
</section>
</div>`;
}
function dashboard(props, { labels, href }) {
	return html`<h1 class="zc-teams-title">${labels.dashboardTitle}</h1>
<p class="zc-teams-intro">${labels.dashboardIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
<section class="zc-teams-card" aria-labelledby="projects-title">
<h2 class="zc-teams-card__title" id="projects-title">${labels.projects}</h2>
${props.projects.length ? html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.projectName}</th><th scope="col">${labels.role}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.projects.map((project) => html`<tr>
<th scope="row" data-label="${labels.projectName}"><span class="zc-teams-strong">${project.name}</span> <span class="zc-teams-muted zc-teams-mono">${project.id}</span></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${project.role}">${roleLabel(project.role, labels)}</span></td>
<td data-label="${labels.actions}"><div class="zc-teams-inline">
${project.editorHref && html`<a class="zc-teams-link" href="${project.editorHref}">${labels.openEditor}<span class="zc-teams-visually-hidden"> (${project.name})</span></a>`}
${project.role === "admin" && html`<a class="zc-teams-link" href="${href(`/projects/${project.id}/members`)}">${labels.members}<span class="zc-teams-visually-hidden"> (${project.name})</span></a>
<a class="zc-teams-link" href="${href(`/projects/${project.id}/audit`)}">${labels.audit}<span class="zc-teams-visually-hidden"> (${project.name})</span></a>`}
</div></td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noProjects}</p>`}
</section>
${props.canCreateProject && html`<section class="zc-teams-card" aria-labelledby="create-title">
<h2 class="zc-teams-card__title" id="create-title">${labels.createProjectTitle}</h2>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href("/projects")}" novalidate>
${field({
		id: "project-name",
		name: "name",
		label: labels.projectName,
		value: props.values.name,
		required: true,
		maxlength: 80
	}, props.errors)}
${field({
		id: "project-id",
		name: "id",
		label: labels.projectId,
		hint: labels.projectIdHint,
		value: props.values.id,
		required: true,
		maxlength: 63,
		spellcheck: false,
		autocomplete: "off"
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${labels.createProject}</button></div>
</form>
</section>`}`;
}
function connectedAppsTable(apps, labels) {
	if (!apps.length) return html`<p class="zc-teams-empty">${labels.connectedAppsEmpty}</p>`;
	return html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.appName}</th><th scope="col">${labels.appProject}</th><th scope="col">${labels.appScopes}</th><th scope="col">${labels.appLastUsed}</th><th scope="col">${labels.appExpires}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${apps.map((app) => html`<tr>
<th scope="row" data-label="${labels.appName}" class="zc-teams-mono">${app.name}</th>
<td data-label="${labels.appProject}">${app.projectName ? html`<span class="zc-teams-strong">${app.projectName}</span> ` : null}<span class="zc-teams-muted zc-teams-mono">${app.projectId}</span></td>
<td data-label="${labels.appScopes}">${app.scopes.map((scope) => labels.scopeNames[scope] ?? scope).join(", ")}</td>
<td data-label="${labels.appLastUsed}">${formatTime(app.lastUsed) ?? labels.never}</td>
<td data-label="${labels.appExpires}">${formatTime(app.expires) ?? labels.never}</td>
<td data-label="${labels.actions}">${app.revokeAction && /^\/(?![/\\])/.test(app.revokeAction) && html`<form method="post" action="${app.revokeAction}"><input type="hidden" name="grant" value="${app.id}"><button class="zc-button zc-button--danger" type="submit">${labels.revokeApp}<span class="zc-teams-visually-hidden"> (${app.name})</span></button></form>`}</td>
</tr>`)}</tbody>
</table>`;
}
function settings(props, { labels, href }) {
	return html`<h1 class="zc-teams-title">${labels.settingsTitle}</h1>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
<section class="zc-teams-card" id="profile" aria-labelledby="profile-title">
<h2 class="zc-teams-card__title" id="profile-title">${labels.profileTitle}</h2>
<p class="zc-teams-card__intro">${labels.email}: <span class="zc-teams-strong">${props.viewer.email}</span></p>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href("/settings/profile")}" novalidate>
${field({
		id: "display-name",
		name: "name",
		label: labels.displayName,
		hint: labels.displayNameHint,
		value: props.values.name ?? props.viewer.name,
		autocomplete: "name",
		required: true,
		maxlength: 80
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${labels.saveProfile}</button></div>
</form>
</section>
${props.google !== "disabled" && html`<section class="zc-teams-card" id="google" aria-labelledby="google-title">
<h2 class="zc-teams-card__title" id="google-title">${labels.googleTitle}</h2>
${props.google === "connected" ? html`<p class="zc-teams-card__intro"><span class="zc-teams-badge zc-teams-badge--ok">${labels.yes}</span> ${labels.googleConnected}</p>` : html`<p class="zc-teams-card__intro">${labels.googleAvailable}</p>
<form class="zc-teams-form" method="post" action="${href("/settings/google")}"><div class="zc-teams-actions"><button class="zc-button" type="submit">${labels.connectGoogle}</button></div></form>`}
</section>`}
<section class="zc-teams-card" id="apps" aria-labelledby="apps-title">
<h2 class="zc-teams-card__title" id="apps-title">${labels.connectedAppsTitle}</h2>
${connectedAppsTable(props.connectedApps, labels)}
</section>
<section class="zc-teams-card" aria-labelledby="signout-title">
<h2 class="zc-teams-card__title" id="signout-title">${labels.signOutTitle}</h2>
<p class="zc-teams-card__intro">${labels.signOutIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signout")}"><div class="zc-teams-actions"><button class="zc-button" type="submit">${labels.signOut}</button></div></form>
</section>`;
}
function projectHeader(project, active, { labels, href }) {
	const current = (tab) => tab === active ? html` aria-current="page"` : null;
	return html`<p class="zc-teams-back"><a class="zc-teams-link" href="${href("/")}">${labels.back}</a></p>
<p class="zc-teams-eyebrow"><span class="zc-teams-strong">${project.name}</span> <span class="zc-teams-mono zc-teams-muted">${project.id}</span></p>
<nav class="zc-teams-tabs" aria-label="${labels.projectNavigation}">
<a class="zc-teams-tabs__link" href="${href(`/projects/${project.id}/members`)}"${current("members")}>${labels.members}</a>
<a class="zc-teams-tabs__link" href="${href(`/projects/${project.id}/audit`)}"${current("audit")}>${labels.audit}</a>
${(project.links ?? []).map((link) => html`<a class="zc-teams-tabs__link" href="${link.href}">${link.label}</a>`)}
</nav>`;
}
function invitationStatus(row, labels) {
	return {
		pending: labels.statusPending,
		accepted: labels.statusAccepted,
		cancelled: labels.statusCancelled,
		expired: labels.statusExpired
	}[row.status];
}
function handoffLabel(row, labels) {
	return {
		accepted: labels.handoffAccepted,
		rejected: labels.handoffRejected,
		unconfirmed: labels.handoffUnconfirmed
	}[row.handoff];
}
function members(props, context) {
	const { labels, href } = context;
	const base = `/projects/${props.project.id}`;
	return html`${projectHeader(props.project, "members", context)}
<h1 class="zc-teams-title">${labels.membersTitle}</h1>
<p class="zc-teams-intro">${labels.membersIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
<section class="zc-teams-card" id="members" aria-labelledby="members-title">
<h2 class="zc-teams-card__title" id="members-title">${labels.membersTitle}</h2>
<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.name}</th><th scope="col">${labels.role}</th><th scope="col">${labels.google}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.members.map((member) => {
		const self = member.userId === props.viewer.userId;
		const selectId = `role-${member.userId}`;
		return html`<tr>
<th scope="row" data-label="${labels.name}"><span class="zc-teams-strong">${member.name}</span>${self && html` <span class="zc-teams-muted">${labels.you}</span>`}<br><span class="zc-teams-muted">${member.email}</span></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${member.role}">${roleLabel(member.role, labels)}</span></td>
<td data-label="${labels.google}">${member.google ? labels.yes : labels.no}</td>
<td data-label="${labels.actions}">${member.role === "revoked" ? null : html`<div class="zc-teams-inline">
<form class="zc-teams-inline" method="post" action="${href(`${base}/role`)}">
<input type="hidden" name="user" value="${member.userId}">
<label class="zc-teams-visually-hidden" for="${selectId}">${fill(labels.roleFor, { name: member.name })}</label>
<select class="zc-teams-select" id="${selectId}" name="role">
<option value="admin"${member.role === "admin" ? html` selected` : null}>${labels.roleAdmin}</option>
<option value="member"${member.role === "member" ? html` selected` : null}>${labels.roleMember}</option>
</select>
<button class="zc-button" type="submit">${labels.changeRole}<span class="zc-teams-visually-hidden"> (${member.name})</span></button>
</form>
<a class="zc-button zc-button--danger" href="${href(`${base}/members/${member.userId}/revoke`)}">${labels.revoke}<span class="zc-teams-visually-hidden"> (${member.name})</span></a>
</div>`}</td>
</tr>`;
	})}</tbody>
</table>
</section>
<section class="zc-teams-card" id="invite" aria-labelledby="invite-title">
<h2 class="zc-teams-card__title" id="invite-title">${labels.inviteTitle}</h2>
<p class="zc-teams-card__intro">${labels.inviteIntro}</p>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href(`${base}/invite`)}" novalidate>
${field({
		id: "invite-email",
		name: "email",
		label: labels.email,
		type: "email",
		value: props.values.email,
		autocomplete: "off",
		required: true,
		maxlength: 254,
		spellcheck: false
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${labels.invite}</button></div>
</form>
</section>
<section class="zc-teams-card" id="invitations" aria-labelledby="invitations-title">
<h2 class="zc-teams-card__title" id="invitations-title">${labels.invitationsTitle}</h2>
${props.invitations.length ? html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.email}</th><th scope="col">${labels.status}</th><th scope="col">${labels.issuedBy}</th><th scope="col">${labels.expires}</th><th scope="col">${labels.delivery}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.invitations.map((row) => {
		const target = fill(labels.invitationFor, { email: row.email });
		const reference = html`<input type="hidden" name="id" value="${row.id}"><input type="hidden" name="generation" value="${String(row.generation)}">`;
		return html`<tr>
<th scope="row" data-label="${labels.email}">${row.email}</th>
<td data-label="${labels.status}"><span class="zc-teams-badge zc-teams-badge--${row.status}">${invitationStatus(row, labels)}</span></td>
<td data-label="${labels.issuedBy}">${row.issuerName ?? ""}</td>
<td data-label="${labels.expires}">${formatTime(row.expires)}</td>
<td data-label="${labels.delivery}">${handoffLabel(row, labels)}</td>
<td data-label="${labels.actions}"><div class="zc-teams-inline">
${row.status !== "accepted" && html`<form method="post" action="${href(`${base}/resend`)}">${reference}<button class="zc-button" type="submit">${labels.resend}<span class="zc-teams-visually-hidden"> (${target})</span></button></form>`}
${row.status === "pending" && html`<form method="post" action="${href(`${base}/cancel`)}">${reference}<button class="zc-button zc-button--danger" type="submit">${labels.cancelInvitation}<span class="zc-teams-visually-hidden"> (${target})</span></button></form>`}
</div></td>
</tr>`;
	})}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noInvitations}</p>`}
</section>`;
}
function confirmRevoke(props, context) {
	const { labels, href } = context;
	const base = `/projects/${props.project.id}`;
	return html`<div class="zc-teams-narrow">
<p class="zc-teams-back"><a class="zc-teams-link" href="${href(`${base}/members`)}">${labels.membersTitle}</a></p>
<section class="zc-teams-card zc-teams-card--danger" aria-labelledby="revoke-title">
<h1 class="zc-teams-title" id="revoke-title" tabindex="-1" autofocus>${labels.revokeTitle}</h1>
<p>${fill(labels.revokeIntro, {
		name: props.member.name,
		email: props.member.email,
		project: props.project.name
	})}</p>
<form class="zc-teams-form" method="post" action="${href(`${base}/revoke`)}">
<input type="hidden" name="user" value="${props.member.userId}">
<div class="zc-teams-actions">
<button class="zc-button zc-button--danger-solid" type="submit">${labels.confirmRevoke}</button>
<a class="zc-button" href="${href(`${base}/members`)}">${labels.keepAccess}</a>
</div>
</form>
</section>
</div>`;
}
function audit(props, context) {
	const { labels } = context;
	return html`${projectHeader(props.project, "audit", context)}
<h1 class="zc-teams-title">${labels.auditTitle}</h1>
<p class="zc-teams-intro">${labels.auditIntro}</p>
<section class="zc-teams-card" aria-labelledby="audit-title">
<h2 class="zc-teams-card__title zc-teams-visually-hidden" id="audit-title">${labels.auditTitle}</h2>
${props.entries.length ? html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.when}</th><th scope="col">${labels.event}</th><th scope="col">${labels.actor}</th><th scope="col">${labels.subject}</th></tr></thead>
<tbody>${props.entries.map((entry) => html`<tr>
<td data-label="${labels.when}">${formatTime(entry.recorded)}</td>
<th scope="row" data-label="${labels.event}">${labels.events[entry.event] ?? entry.event}</th>
<td data-label="${labels.actor}">${entry.actor}</td>
<td data-label="${labels.subject}">${entry.subject}</td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noAudit}</p>`}
${(props.olderHref || props.newestHref) && html`<nav class="zc-teams-inline zc-teams-pager" aria-label="${labels.auditTitle}">
${props.newestHref && html`<a class="zc-teams-link" href="${props.newestHref}">${labels.newest}</a>`}
${props.olderHref && html`<a class="zc-teams-link" href="${props.olderHref}">${labels.older}</a>`}
</nav>`}
</section>`;
}
function refusal(props, { labels, href }) {
	const forbidden = props.status === 403;
	return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${forbidden ? labels.forbiddenTitle : labels.notFoundTitle}</h1>
<p>${forbidden ? labels.forbiddenIntro : labels.notFoundIntro}</p>
${props.viewer && html`<p><a class="zc-teams-link" href="${href("/")}">${labels.back}</a></p>`}
</div>`;
}
/** The built-in views. Pass a subset of replacements as `views` to `createTeamsConsole`. */
function consent(props, { labels }) {
	const errors = props.message ? [{
		message: labels.consentNothingSelected,
		field: `scope-${props.scopes[0]?.scope ?? ""}`
	}] : [];
	return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${labels.consentTitle}</h1>
${errorSummary(errors, labels)}
<section class="zc-teams-card" aria-labelledby="consent-app">
<h2 class="zc-teams-card__title" id="consent-app"><span class="zc-teams-mono">${props.clientId}</span></h2>
<p class="zc-teams-card__intro">${fill(labels.consentIntro, {
		client: props.clientId,
		name: props.person.name,
		email: props.person.email,
		project: props.project.name
	})}</p>
<p class="zc-teams-muted">${labels.consentResource}: <span class="zc-teams-mono">${props.resource}</span></p>
<form class="zc-teams-form" method="post" action="${props.action}">
<fieldset class="zc-teams-choices"${errors.length ? html` aria-describedby="consent-error" aria-invalid="true"` : null}>
<legend class="zc-teams-field__label">${labels.consentChoose}</legend>
${errors.length ? html`<p class="zc-teams-field__error" id="consent-error">${labels.consentNothingSelected}</p>` : null}
${props.scopes.map(({ scope, description }) => html`<label class="zc-teams-choice" for="scope-${scope}">
<input class="zc-teams-choice__box" type="checkbox" id="scope-${scope}" name="scope" value="${scope}">
<span><span class="zc-teams-strong">${labels.scopeNames[scope] ?? scope}</span><span class="zc-teams-choice__hint">${labels.scopeDescriptions[scope] ?? description}</span></span>
</label>`)}
</fieldset>
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit" name="decision" value="allow">${labels.consentAllow}</button><button class="zc-button" type="submit" name="decision" value="deny">${labels.consentDeny}</button></div>
</form>
</section>
</div>`;
}
function oauthMessage(props, { labels, href }) {
	return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${props.title}</h1>
<section class="zc-teams-card"><p class="zc-teams-card__intro">${props.message}</p>
<p><a class="zc-teams-link" href="${href("/")}">${labels.back}</a></p></section>
</div>`;
}
function connections(props, { labels }) {
	return html`<h1 class="zc-teams-title">${labels.connectedAppsTitle}</h1>
${notice(props.revoked ? labels.appRevoked : null, labels)}
<section class="zc-teams-card" id="apps" aria-labelledby="apps-title">
<h2 class="zc-teams-card__title" id="apps-title">${props.person.email}</h2>
${connectedAppsTable(props.connectedApps, labels)}
</section>`;
}
var teamViews = Object.freeze({
	document: documentView,
	signIn,
	dashboard,
	settings,
	members,
	confirmRevoke,
	audit,
	refusal,
	consent,
	oauthMessage,
	connections
});
// src/hosted-teams/console/console.ts
/** The console's Content-Security-Policy: nothing but same-origin styles, images and form posts. */
var CONSOLE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
/**
* The policy of a page that shows a Google button. Browsers enforce form-action on the redirects a form submission
* follows, so the same-origin POST that answers 303 to Google's authorization endpoint needs that one origin too.
*/
var CONSOLE_CSP_GOOGLE = CONSOLE_CSP.replace("form-action 'self'", "form-action 'self' https://accounts.google.com");
var SECURITY_HEADERS = Object.freeze({
	"Content-Security-Policy": CONSOLE_CSP,
	"X-Frame-Options": "DENY"
});
var NOTICES = [
	"signed-in",
	"joined",
	"project-created",
	"profile-saved",
	"google-connected",
	"invited",
	"resent",
	"cancelled",
	"role-changed",
	"revoked",
	"app-revoked"
];
var MAX_FORM_LENGTH = 8192;
var TeamsConsoleConfigurationError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "TeamsConsoleConfigurationError";
	}
};
/** A stylesheet response for hosts that route `console.css` themselves. */
function consoleStylesheetResponse(css) {
	return new Response(css, { headers: {
		"Content-Type": "text/css; charset=utf-8",
		"Cache-Control": "public, max-age=3600",
		"X-Content-Type-Options": "nosniff"
	} });
}
function withSecurity(response) {
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
	return response;
}
function bare(status) {
	return new Response(null, {
		status,
		headers: {
			...PRIVATE_HEADERS,
			...SECURITY_HEADERS
		}
	});
}
/** Only a same-origin path or an https URL may become the editor link. */
function safeEditorHref(value) {
	if (typeof value !== "string" || value.length > 2048) return null;
	if (/^\/(?![/\\])\S*$/.test(value)) return value;
	try {
		return new URL(value).protocol === "https:" ? value : null;
	} catch {
		return null;
	}
}
async function readForm(request) {
	if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
	const text = await readCapped(request, MAX_FORM_LENGTH);
	return text === null || text === TOO_LARGE ? null : new URLSearchParams(text);
}
function createTeamsConsole(options = {}) {
	const basePath = options.basePath ?? "";
	if (basePath !== "" && !/^(?:\/[a-z0-9][a-z0-9-]*)+$/.test(basePath)) throw new TeamsConsoleConfigurationError("basePath must be empty or a lowercase path like /account.");
	const labels = consoleLabels(options.locale ?? "en", options.labels);
	const views = {
		...teamViews,
		...options.views
	};
	const homePath = options.homePath;
	if (homePath !== void 0 && !/^(?:\/[a-z0-9][a-z0-9-]*)+$/.test(homePath)) throw new TeamsConsoleConfigurationError("homePath must be a lowercase path like /team.");
	const href = (path) => !/^\/(?:$|[?#])/.test(path) ? basePath + path : homePath !== void 0 ? homePath + path.slice(1) : basePath ? basePath + path.slice(1) : path;
	const stylesheetHref = options.stylesheetHref ?? href("/console.css");
	if (!/^\/(?![/\\])\S*$/.test(stylesheetHref)) throw new TeamsConsoleConfigurationError("stylesheetHref must be a same-origin path.");
	const context = {
		labels,
		locale: options.locale ?? "en",
		href,
		stylesheetHref
	};
	const teamsOptions = {
		projectCreation: options.projectCreation,
		bootstrapProject: options.bootstrapProject,
		fetch: options.fetch
	};
	const googleOptions = {
		fetch: options.fetch,
		failurePath: href("/google-failed"),
		connectedPath: href("/settings?notice=google-connected")
	};
	const noticeText = {
		"signed-in": labels.signedIn,
		joined: labels.joined,
		"project-created": labels.projectCreated,
		"profile-saved": labels.profileSaved,
		"google-connected": labels.googleConnectedNotice,
		invited: labels.invited,
		resent: labels.resent,
		cancelled: labels.cancelled,
		"role-changed": labels.roleChanged,
		revoked: labels.revoked,
		"app-revoked": labels.appRevoked
	};
	const appsRevokePath = href("/settings/apps/revoke");
	const connectedApps = options.connectedApps ?? (async (env, viewer) => (await listConnections(env, viewer.userId)).map((connection) => ({
		id: connection.grantId,
		name: connection.clientId,
		projectId: connection.projectId,
		projectName: connection.projectName,
		scopes: connection.scopes,
		lastUsed: connection.lastUsed,
		expires: connection.expires,
		revokeAction: appsRevokePath
	})));
	const revokeConnectedApp = options.revokeConnectedApp ?? ((env, viewer, grantId) => revokeConnection(env, viewer.userId, grantId));
	const noticeFrom = (url) => {
		const key = url.searchParams.get("notice");
		return key && NOTICES.includes(key) ? noticeText[key] : null;
	};
	function page(status, title, body, viewer, nav, google = false) {
		const markup = views.document({
			title,
			body,
			viewer,
			nav
		}, context).toString();
		return new Response(markup, {
			status,
			headers: {
				...PRIVATE_HEADERS,
				...SECURITY_HEADERS,
				...google ? { "Content-Security-Policy": CONSOLE_CSP_GOOGLE } : {},
				"Content-Type": "text/html; charset=utf-8"
			}
		});
	}
	const redirect = (path, cookies = []) => withSecurity(seeOther(href(path), cookies));
	const refusalPage = (status, viewer) => page(status, status === 403 ? labels.forbiddenTitle : labels.notFoundTitle, views.refusal({
		viewer,
		status
	}, context), viewer, null);
	function signInPage(status, url, errors = [], values = {}, env, back = null) {
		const googleErrors = url.searchParams.get("google") === "failed" ? [{ message: labels.googleFailed }] : [];
		const google = !!env && googleEnabled(env);
		const body = views.signIn({
			sent: url.searchParams.get("sent") === "1",
			google,
			errors: [...googleErrors, ...errors],
			notice: noticeFrom(url),
			values,
			back
		}, context);
		return page(status, labels.signInTitle, body, null, null, google);
	}
	async function dashboardPage(status, url, env, viewer, errors = [], values = {}) {
		const projects = (await listProjects(env.DB, viewer.userId)).map((project) => ({
			...project,
			editorHref: safeEditorHref(options.editorHref?.(project.id))
		}));
		const body = views.dashboard({
			viewer,
			projects,
			canCreateProject: await canCreateProject(env.DB, viewer.userId),
			errors,
			notice: noticeFrom(url),
			values
		}, context);
		return page(status, labels.dashboardTitle, body, viewer, "projects");
	}
	async function settingsPage(status, url, env, viewer, errors = [], values = {}) {
		const googleErrors = url.searchParams.get("google") === "failed" ? [{
			message: labels.googleFailed,
			field: "google"
		}] : [];
		const apps = await connectedApps(env, viewer);
		const google = await googleStatus(env, viewer.userId);
		const body = views.settings({
			viewer,
			google,
			connectedApps: apps,
			errors: [...googleErrors, ...errors],
			notice: noticeFrom(url),
			values
		}, context);
		return page(status, labels.settingsTitle, body, viewer, "settings", google === "available");
	}
	async function projectRef(env, id) {
		const row = await env.DB.prepare("SELECT id, name FROM team_projects WHERE id=?").bind(id).first();
		return row ? {
			id: row.id,
			name: row.name
		} : null;
	}
	async function withLinks(env, viewer, project) {
		if (!options.projectLinks) return project;
		const role = await projectRole(env.DB, viewer.userId, project.id);
		if (role !== "admin" && role !== "member") return project;
		const links = options.projectLinks(project.id, role).filter((link) => typeof link.label === "string" && link.label.trim() !== "" && typeof link.href === "string" && link.href.length <= 2048 && /^\/(?![/\\])\S*$/.test(link.href));
		return links.length ? {
			...project,
			links
		} : project;
	}
	async function membersPage(status, url, env, viewer, bare, errors = [], values = {}) {
		const [listed, invitations, project] = await Promise.all([
			listMembers(env, viewer.userId, bare.id),
			listInvitations(env, viewer.userId, bare.id),
			withLinks(env, viewer, bare)
		]);
		if (!listed.ok || !invitations.ok) return refusalPage(403, viewer);
		const members = listed.value.map((member) => ({
			userId: member.userId,
			name: member.name,
			email: member.email,
			role: member.role,
			google: !!member.google
		}));
		const body = views.members({
			viewer,
			project,
			members,
			invitations: invitations.value,
			errors,
			notice: noticeFrom(url),
			values
		}, context);
		return page(status, `${labels.membersTitle} · ${project.name}`, body, viewer, "projects");
	}
	async function auditPage(url, env, viewer, bare) {
		const project = await withLinks(env, viewer, bare);
		const limit = 50;
		const beforeParam = url.searchParams.get("before");
		const before = beforeParam && /^\d{1,15}$/.test(beforeParam) ? Number(beforeParam) : void 0;
		const read = await readAudit(env, viewer.userId, project.id, {
			before,
			limit
		});
		if (!read.ok) return refusalPage(403, viewer);
		const rows = read.value;
		const ids = [...new Set(rows.flatMap((row) => [row.actor, row.subject]))];
		const names = /* @__PURE__ */ new Map();
		for (let start = 0; start < ids.length; start += 90) {
			const chunk = ids.slice(start, start + 90);
			const marks = chunk.map(() => "?").join(",");
			const users = (await env.DB.prepare(`SELECT id, name, email FROM user WHERE id IN (${marks})`).bind(...chunk).all()).results ?? [];
			for (const user of users) names.set(user.id, `${user.name} (${user.email})`);
			const invitations = (await env.DB.prepare(`SELECT id, email FROM team_invitations WHERE project_id=? AND id IN (${marks})`).bind(project.id, ...chunk).all()).results ?? [];
			for (const invitation of invitations) if (!names.has(invitation.id)) names.set(invitation.id, invitation.email);
		}
		const entries = rows.map((row) => ({
			id: row.id,
			recorded: row.recorded,
			event: row.event,
			actor: names.get(row.actor) ?? row.actor,
			subject: names.get(row.subject) ?? row.subject
		}));
		const auditHref = href(`/projects/${project.id}/audit`);
		const body = views.audit({
			viewer,
			project,
			entries,
			olderHref: rows.length === limit ? `${auditHref}?before=${rows[rows.length - 1].id}` : null,
			newestHref: before !== void 0 ? auditHref : null
		}, context);
		return page(200, `${labels.auditTitle} · ${project.name}`, body, viewer, "projects");
	}
	function refusalMessage(reason, invalid) {
		switch (reason) {
			case "invalid": return invalid;
			case "too-soon": return labels.tooSoon;
			case "last-admin": return labels.lastAdmin;
			case "rejected": return labels.deliveryRejected;
			case "unconfirmed": return labels.deliveryUnconfirmed;
			default: return labels.stale;
		}
	}
	const refusalCode = (reason) => reason === "invalid" ? 400 : reason === "rejected" || reason === "unconfirmed" ? 503 : reason === "forbidden" ? 403 : 409;
	async function projectRoute(request, url, env, viewer, rest) {
		const match = /^\/projects\/([^/]+)\/(members|audit|invite|resend|cancel|role|revoke)$/.exec(rest) ?? /^\/projects\/([^/]+)\/members\/([a-f0-9]{32})\/(revoke)$/.exec(rest);
		if (!match) return null;
		const projectId = match[1];
		const action = match[3] === "revoke" && match.length === 4 && /^[a-f0-9]{32}$/.test(match[2]) ? "confirm-revoke" : match[2];
		if (!validProjectId(projectId)) return refusalPage(404, viewer);
		const role = await projectRole(env.DB, viewer.userId, projectId);
		if (role === null || role === "revoked") return refusalPage(404, viewer);
		if (role !== "admin") return refusalPage(403, viewer);
		const project = await projectRef(env, projectId);
		if (!project) return refusalPage(404, viewer);
		if ((action === "members" || action === "audit" || action === "confirm-revoke") !== (request.method === "GET" || request.method === "HEAD")) return bare(405);
		if (action === "members") return membersPage(200, url, env, viewer, project);
		if (action === "audit") return auditPage(url, env, viewer, project);
		if (action === "confirm-revoke") {
			const listed = await listMembers(env, viewer.userId, project.id);
			const member = listed.ok ? listed.value.find((row) => row.userId === match[2] && row.role !== "revoked") : void 0;
			if (!member) return refusalPage(404, viewer);
			const body = views.confirmRevoke({
				viewer,
				project,
				member: {
					userId: member.userId,
					name: member.name,
					email: member.email,
					role: member.role,
					google: !!member.google
				}
			}, context);
			return page(200, labels.revokeTitle, body, viewer, "projects");
		}
		const form = await readForm(request);
		if (!form) return bare(400);
		const members = `/projects/${project.id}/members`;
		const finish = async (result, notice, fieldId, invalid, values = {}, anchor = "") => {
			if (result.ok) return redirect(`${members}?notice=${notice}${anchor}`);
			if (result.reason === "forbidden") return refusalPage(403, viewer);
			const message = result.reason === "conflict" && action === "invite" ? labels.inviteConflict : refusalMessage(result.reason, invalid);
			return membersPage(refusalCode(result.reason), url, env, viewer, project, [{
				message,
				field: fieldId
			}], values);
		};
		const generation = Number(form.get("generation"));
		switch (action) {
			case "invite": {
				const email = form.get("email") ?? "";
				return finish(await invite(env, viewer.userId, project.id, email), "invited", "invite-email", labels.inviteInvalid, { email }, "#invitations");
			}
			case "resend": return finish(await resendInvitation(env, viewer.userId, project.id, form.get("id"), generation), "resent", "invitations", labels.stale, {}, "#invitations");
			case "cancel": return finish(await cancelInvitation(env, viewer.userId, project.id, form.get("id"), generation), "cancelled", "invitations", labels.stale, {}, "#invitations");
			case "role": {
				const requested = form.get("role");
				return finish(requested === "admin" || requested === "member" ? await changeRole(env, viewer.userId, project.id, form.get("user"), requested) : {
					ok: false,
					reason: "invalid"
				}, "role-changed", "members", labels.stale);
			}
			case "revoke": return finish(await revokeMember(env, viewer.userId, project.id, form.get("user")), "revoked", "members", labels.stale);
		}
		return null;
	}
	async function handle(request, env, executionContext) {
		const url = new URL(request.url);
		if (url.pathname === "/api/auth/callback/google") return withSecurity(await googleCallback(request, env, googleOptions));
		let rest;
		if (basePath === "") rest = url.pathname;
		else if (url.pathname === basePath) rest = "/";
		else if (url.pathname.startsWith(basePath + "/")) rest = url.pathname.slice(basePath.length);
		else return null;
		const get = request.method === "GET" || request.method === "HEAD";
		const post = request.method === "POST";
		if (rest === "/console.css" && options.stylesheet !== void 0) return get ? consoleStylesheetResponse(options.stylesheet) : bare(405);
		if (!(rest === "/" || rest === "/signin" || rest.startsWith("/signin/") || rest === "/signout" || rest === "/google-failed" || rest === "/settings" || rest.startsWith("/settings/") || rest === "/projects" || rest.startsWith("/projects/"))) return null;
		if (!get && !post) return bare(405);
		if (!sameOrigin(request, env)) return bare(403);
		const backOf = (value) => safeReturnPath(value, env.AUTH_ORIGIN, "") || null;
		if (rest === "/signout") return post ? withSecurity(await signOut(request, env, href("/signin"))) : bare(405);
		if (rest === "/signin/code") {
			if (!post) return bare(405);
			const form = await readForm(request);
			const email = form?.get("email") ?? "";
			const back = backOf(form?.get("back"));
			if (!normalizeEmail(email)) return signInPage(400, url, [{
				message: labels.emailInvalid,
				field: "email"
			}], { email }, env, back);
			try {
				await issueLoginCode(env, email, teamsOptions, { waitUntil: (promise) => executionContext ? executionContext.waitUntil(promise) : void promise.catch(() => void 0) });
			} catch {}
			return redirect(`/signin?sent=1${back ? `&back=${encodeURIComponent(back)}` : ""}`);
		}
		if (rest === "/signin/verify") {
			if (!post) return bare(405);
			const form = await readForm(request);
			const back = backOf(form?.get("back"));
			const redeemed = form ? await redeemCode(env, form.get("code")) : null;
			if (!redeemed) return signInPage(400, new URL(href("/signin"), url), [{
				message: labels.codeInvalid,
				field: "code"
			}], {}, env, back);
			if (back) return withSecurity(seeOther(back, [redeemed.cookie]));
			const notice = redeemed.kind === "invite" ? "joined" : redeemed.kind === "bootstrap" ? "project-created" : "signed-in";
			return redirect(`/?notice=${notice}`, [redeemed.cookie]);
		}
		if (rest === "/signin/google") {
			if (!post) return bare(405);
			const back = backOf((await readForm(request))?.get("back"));
			return withSecurity(await googleStart(request, env, {
				connect: false,
				back: back ?? href("/")
			}, googleOptions));
		}
		const viewer = await resolveIdentity(request, env);
		if (rest === "/signin") {
			if (!get) return bare(405);
			const back = backOf(url.searchParams.get("back"));
			if (viewer) return back ? withSecurity(seeOther(back)) : redirect("/");
			return signInPage(200, url, [], {}, env, back);
		}
		if (rest === "/google-failed") return get ? redirect(viewer ? "/settings?google=failed" : "/signin?google=failed") : bare(405);
		if (!viewer) return redirect("/signin");
		if (rest === "/") return get ? dashboardPage(200, url, env, viewer) : bare(405);
		if (rest === "/projects") {
			if (!post) return bare(405);
			const form = await readForm(request);
			if (!form) return bare(400);
			const values = {
				id: form.get("id") ?? "",
				name: form.get("name") ?? ""
			};
			const created = await createProject(env, viewer.userId, values);
			if (created.ok) return redirect("/?notice=project-created");
			if (created.reason === "forbidden") return refusalPage(403, viewer);
			const conflict = created.reason === "conflict";
			return dashboardPage(conflict ? 409 : 400, url, env, viewer, [{
				message: conflict ? labels.projectConflict : labels.projectInvalid,
				field: conflict ? "project-id" : validProjectId(values.id) ? "project-name" : "project-id"
			}], values);
		}
		if (rest === "/settings") return get ? settingsPage(200, url, env, viewer) : bare(405);
		if (rest === "/settings/profile") {
			if (!post) return bare(405);
			const form = await readForm(request);
			if (!form) return bare(400);
			const name = form.get("name") ?? "";
			const updated = await updateProfile(env, viewer.userId, { name });
			if (updated.ok) return redirect("/settings?notice=profile-saved");
			if (updated.reason === "forbidden") return refusalPage(403, viewer);
			return settingsPage(400, url, env, viewer, [{
				message: labels.profileInvalid,
				field: "display-name"
			}], { name });
		}
		if (rest === "/settings/apps/revoke") {
			if (!post) return bare(405);
			const form = await readForm(request);
			const grant = form?.get("grant");
			if (!form || form.size !== 1 || !grant) return bare(400);
			if (await revokeConnectedApp(env, viewer, grant)) return redirect("/settings?notice=app-revoked#apps");
			return settingsPage(409, url, env, viewer, [{
				message: labels.stale,
				field: "apps-title"
			}]);
		}
		if (rest === "/settings/google") return post ? withSecurity(await googleStart(request, env, { connect: true }, googleOptions)) : bare(405);
		return await projectRoute(request, url, env, viewer, rest) ?? refusalPage(404, viewer);
	}
	const oauthDocument = (title, body) => views.document({
		title,
		body,
		viewer: null,
		nav: null
	}, context).toString();
	return {
		views,
		labels,
		basePath,
		stylesheetHref,
		handle,
		oauthPages: Object.freeze({
			signInPath: href("/signin"),
			connectionsPath: href("/settings/apps"),
			stylesheet: stylesheetHref,
			renderConsent: (view) => oauthDocument(labels.consentTitle, views.consent({
				action: view.action,
				clientId: view.client.id,
				project: view.project,
				person: view.person,
				resource: view.resource,
				scopes: view.scopes,
				message: view.message ?? null
			}, context)),
			renderError: (view) => oauthDocument(view.title, views.oauthMessage({
				title: view.title,
				message: view.message
			}, context)),
			renderConnections: (view) => oauthDocument(labels.connectedAppsTitle, views.connections({
				person: view.person,
				revoked: view.revoked,
				connectedApps: view.connections.map((connection) => ({
					id: connection.grantId,
					name: connection.clientId,
					projectId: connection.projectId,
					projectName: connection.projectName,
					scopes: connection.scopes,
					lastUsed: connection.lastUsed,
					expires: connection.expires,
					revokeAction: view.action
				}))
			}, context))
		}),
		async fetch(request, env, executionContext) {
			return await handle(request, env, executionContext) ?? refusalPage(404, null);
		}
	};
}
export { CONSOLE_CSP, CONSOLE_CSP_GOOGLE, SafeHtml, TeamsConsoleConfigurationError, connectedAppsTable, consoleLabels, consoleStylesheetResponse, createTeamsConsole, errorSummary, escapeHtml, field, formatTime, html, notice, roleLabel, teamViews, teamsConsoleLabels, teamsConsoleLabelsJa };

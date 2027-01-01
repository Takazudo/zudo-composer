import { c as googleStart, f as cancelLink, h as sendLinkCode, l as googleStatus, m as pendingLink, o as googleConnectionProof, p as confirmLink, s as googleEnabled, u as handleGoogleCallback } from "./chunks/google-Bj2B3z8A.mjs";
import { C as PRIVATE_HEADERS, D as safeReturnPath, E as normalizeName, F as hmacSign, I as hmacVerify, O as sameOrigin, R as randomHex, S as deliverCode, T as normalizeEmail, V as sha256Hex, _ as resolveIdentity, a as issueLoginCode, c as redeemCode, f as clearedSessionCookie, g as readCookie, j as validProjectId, k as seeOther, l as ACTIVE_USER_SQL, m as prepareSession, p as freshSession, s as normalizeCode, u as FRESH_SESSION_SQL, y as signOut, z as randomToken } from "./chunks/codes-Boee-MQe.mjs";
import { S as revokeConnection, b as readCapped, d as TOO_LARGE, h as listConnections } from "./chunks/oauth-DbvvFcQ4.mjs";
import { _ as revokeMember, a as cancelInvitation, c as invite, d as listProjects, f as projectRole, g as resendInvitation, i as canCreateProject, l as listInvitations, o as changeRole, p as readAudit, s as createProject, u as listMembers } from "./chunks/registry-BVmDnh_h.mjs";
import { i as withProjectMember, n as teamsReady } from "./chunks/readiness-KlTB1NX4.mjs";
// src/hosted-teams/credentials.ts
async function admit(env, action, email, network) {
	if (!network || network.length > 256) return false;
	const address = await hmacSign(env.AUTH_SECRET, "address", email);
	const bucket = await hmacSign(env.AUTH_SECRET, "network", network);
	const prefix = "limit:" + action + ":";
	const send = action === "send";
	const [, result] = await env.DB.batch([env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'limit:%' AND expiresAt<=datetime('now')"), env.DB.prepare(`INSERT INTO verification(id,identifier,value,createdAt,updatedAt,expiresAt)
 SELECT ?1,?2||?3||':'||?1,?4,datetime('now'),datetime('now'),datetime('now','+1 hour')
 WHERE (SELECT count(*) FROM verification WHERE identifier BETWEEN ?2||?3||':' AND ?2||?3||':~')<?5
 AND (SELECT count(*) FROM verification WHERE identifier BETWEEN ?2 AND ?2||'~' AND value=?4)<?6
 AND (?7=0 OR NOT EXISTS(SELECT 1 FROM verification WHERE identifier BETWEEN ?2||?3||':' AND ?2||?3||':~' AND createdAt>datetime('now','-60 seconds')))`).bind(randomHex(), prefix, address, bucket, send ? 3 : 15, send ? 30 : 60, send ? 1 : 0)]);
	return !!result?.meta?.changes;
}
var parameters = {
	version: "scrypt-v1",
	N: 16384,
	r: 8,
	p: 5
};
function validRecord(record) {
	return record?.version === parameters.version && record.N === parameters.N && record.r === parameters.r && record.p === parameters.p && typeof record.salt === "string" && /^[a-f0-9]{32}$/.test(record.salt) && typeof record.result === "string" && /^[a-f0-9]{64}$/.test(record.result);
}
function validPassword(input) {
	if (typeof input !== "string" || input.length < 15 || input.length > 256 || /[\uD800-\uDFFF]/u.test(input)) return false;
	const length = Array.from(input).length;
	return length >= 15 && length <= 128;
}
var busy = 0;
async function bounded(work) {
	if (busy >= 2) return null;
	busy++;
	try {
		return await work();
	} catch {
		return null;
	} finally {
		busy--;
	}
}
async function passwordLogin(env, adapter, email, password, network) {
	if (!validPassword(password) || !await admit(env, "login", email, network)) return null;
	const db = env.DB;
	const row = await db.prepare(`SELECT c.user_id,c.record,c.revision FROM team_credentials c JOIN user u ON u.id=c.user_id
 WHERE u.email=? AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}`).bind(email).first();
	let record;
	try {
		if (row) record = JSON.parse(row.record);
	} catch {}
	const dummy = {
		...parameters,
		salt: randomHex(16),
		result: randomHex(32)
	};
	const candidate = record && validRecord(record) ? record : dummy;
	if (await bounded(() => adapter.verify(password, candidate)) !== true || candidate === dummy || !row) return null;
	const session = await prepareSession(env, {
		from: "team_credentials c JOIN user u ON u.id=c.user_id",
		userColumn: "u.id",
		where: `u.id=? AND u.email=? AND u.emailVerified=1 AND c.revision=? AND c.record=? AND ${ACTIVE_USER_SQL("u.id")}`,
		params: [
			row.user_id,
			email,
			row.revision,
			row.record
		]
	});
	const [started] = await db.batch([session.statement, db.prepare(`INSERT INTO team_audit(actor,subject,event)
 SELECT userId,userId,'login-password' FROM session WHERE id=?`).bind(session.sessionId)]);
	return started?.meta?.changes ? session.cookie : null;
}
var resetName = (env) => env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-reset" : "zc-reset";
function resetBrowser(request, env) {
	const value = readCookie(request, resetName(env));
	const token = value && /^[a-zA-Z0-9_-]{43}$/.test(value) ? value : randomToken();
	const cookie = (clear = false) => `${resetName(env)}=${clear ? "" : token}; Path=/; Max-Age=${clear ? 0 : 900}; Secure; HttpOnly; SameSite=Lax`;
	return {
		token,
		cookie
	};
}
var browserDigest = (token, email) => sha256Hex("password-set:" + token + ":" + email);
async function issuePasswordCode(env, { email, viewer, token, network }, delivery) {
	if (!await admit(env, "send", email, network)) return "suppressed";
	const code = randomHex();
	const browser = await browserDigest(token, email);
	const [issued] = await env.DB.batch([env.DB.prepare(`INSERT INTO team_password_challenges(user_id,email,purpose,browser,session_id,revision,digest,expires)
 SELECT u.id,u.email,'password-set',?2,?3,coalesce(c.revision,0),?4,unixepoch()+900
 FROM user u LEFT JOIN team_credentials c ON c.user_id=u.id
 WHERE u.email=?1 AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}
 AND (?3 IS NULL OR EXISTS(SELECT 1 FROM session WHERE id=?3 AND userId=u.id AND expiresAt>datetime('now')))
 ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,browser=excluded.browser,session_id=excluded.session_id,
 revision=excluded.revision,digest=excluded.digest,expires=excluded.expires,failures=0`).bind(email, browser, viewer?.sessionId ?? null, await sha256Hex(browser + ":" + code))]);
	if (!issued.meta?.changes) return "suppressed";
	const handoff = deliverCode(env, email, code, "password-set");
	if (!delivery.waitUntil) return handoff;
	delivery.waitUntil(handoff);
	return "queued";
}
async function replacePassword(env, adapter, { email, viewer, token, network }, input, password) {
	if (!validPassword(password) || !await admit(env, "verify", email, network)) return false;
	const browser = await browserDigest(token, email);
	const digest = await sha256Hex(browser + ":" + (normalizeCode(input) ?? ""));
	const db = env.DB;
	const params = [
		browser,
		viewer?.sessionId ?? null,
		digest,
		email
	];
	const live = `browser=?1 AND session_id IS ?2 AND purpose='password-set' AND expires>unixepoch() AND failures<5`;
	const eligible = `${live} AND digest=?3 AND p.email=?4 AND u.email=p.email AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}
 AND (?2 IS NULL OR EXISTS(SELECT 1 FROM session WHERE id=?2 AND userId=u.id AND expiresAt>datetime('now')))
 AND p.revision=coalesce((SELECT revision FROM team_credentials WHERE user_id=u.id),0)`;
	const from = "team_password_challenges p JOIN user u ON u.id=p.user_id";
	const [, valid] = await db.batch([db.prepare(`UPDATE team_password_challenges SET failures=failures+1 WHERE ${live} AND digest<>?3 AND email=?4`).bind(...params), db.prepare(`SELECT u.id FROM ${from} WHERE ${eligible}`).bind(...params)]);
	const user = valid.results?.[0];
	if (!user) return false;
	const salt = randomHex(16);
	const result = await bounded(() => adapter.hash(password, {
		...parameters,
		salt
	}));
	if (!result || !validRecord({
		...parameters,
		salt,
		result
	})) return false;
	const record = JSON.stringify({
		...parameters,
		salt,
		result
	});
	const won = "EXISTS(SELECT 1 FROM team_credentials WHERE user_id=?1 AND record=?2)";
	const [written] = await db.batch([
		db.prepare(`INSERT INTO team_credentials(user_id,record,revision)
 SELECT u.id,?5,p.revision+1 FROM ${from} WHERE ${eligible} AND u.id=?6
 ON CONFLICT(user_id) DO UPDATE SET record=excluded.record,revision=excluded.revision,changed=unixepoch()`).bind(...params, record, user.id),
		db.prepare(`DELETE FROM team_password_challenges WHERE user_id=?1 AND ${won}`).bind(user.id, record),
		db.prepare(`DELETE FROM team_codes WHERE email=?3 AND kind='login' AND consumed IS NULL AND ${won}`).bind(user.id, record, email),
		db.prepare(`DELETE FROM verification WHERE identifier GLOB 'account-link:*' AND json_extract(value,'$.userId')=?1 AND ${won}`).bind(user.id, record),
		db.prepare(`DELETE FROM verification WHERE identifier='settings-google:'||?1 AND ${won}`).bind(user.id, record),
		db.prepare(`DELETE FROM session WHERE userId=?1 AND ${won}`).bind(user.id, record),
		db.prepare(`INSERT INTO team_audit(actor,subject,event) SELECT ?1,?1,'password-set' WHERE ${won}`).bind(user.id, record)
	]);
	return !!written.meta?.changes;
}
var refreshKey = (viewer) => "settings-google:" + viewer.userId;
var refreshDigest = (viewer, code) => sha256Hex("settings-google:" + viewer.sessionId + ":" + code);
var liveViewer = `s.id=? AND u.id=? AND u.email=? AND u.emailVerified=1 AND s.expiresAt>datetime('now') AND ${ACTIVE_USER_SQL("u.id")}`;
async function sendSettingsCode(env, viewer, network, delivery) {
	if (!await admit(env, "send", viewer.email, network)) return;
	const code = randomHex();
	const [start] = await env.DB.batch([env.DB.prepare(`INSERT INTO verification(id,identifier,value,createdAt,updatedAt,expiresAt)
 SELECT ?,?,json_object('digest',?,'failures',0,'email',u.email,'session',s.id),datetime('now'),datetime('now'),datetime('now','+5 minutes')
 FROM session s JOIN user u ON s.userId=u.id WHERE ${liveViewer}
 ON CONFLICT(identifier) DO UPDATE SET id=excluded.id,value=excluded.value,createdAt=excluded.createdAt,
 updatedAt=excluded.updatedAt,expiresAt=excluded.expiresAt`).bind(randomHex(), refreshKey(viewer), await refreshDigest(viewer, code), viewer.sessionId, viewer.userId, viewer.email)]);
	if (!start.meta?.changes) return;
	const handoff = deliverCode(env, viewer.email, code);
	if (delivery.waitUntil) delivery.waitUntil(handoff);
	else await handoff;
}
async function refreshSettings(env, viewer, network, input) {
	if (!await admit(env, "verify", viewer.email, network)) return null;
	const digest = await refreshDigest(viewer, normalizeCode(input) ?? "");
	const db = env.DB;
	const key = refreshKey(viewer);
	const session = await prepareSession(env, {
		from: "session s JOIN user u ON u.id=s.userId JOIN verification v ON v.identifier=?",
		userColumn: "u.id",
		where: `${liveViewer} AND v.expiresAt>datetime('now') AND json_extract(v.value,'$.email')=u.email
 AND json_extract(v.value,'$.session')=s.id AND json_extract(v.value,'$.digest')=? AND json_extract(v.value,'$.failures')<5`,
		params: [
			key,
			viewer.sessionId,
			viewer.userId,
			viewer.email,
			digest
		]
	});
	const [started] = await db.batch([
		session.statement,
		db.prepare(`UPDATE verification SET value=json_set(value,'$.failures',json_extract(value,'$.failures')+1)
 WHERE identifier=? AND json_extract(value,'$.session')=? AND json_extract(value,'$.digest')<>? AND json_extract(value,'$.failures')<5`).bind(key, viewer.sessionId, digest),
		db.prepare("DELETE FROM verification WHERE identifier=? AND EXISTS(SELECT 1 FROM session WHERE id=?)").bind(key, session.sessionId),
		db.prepare("DELETE FROM session WHERE id=? AND EXISTS(SELECT 1 FROM session WHERE id=?)").bind(viewer.sessionId, session.sessionId)
	]);
	return started.meta?.changes ? session.cookie : null;
}
// src/theme/theme.ts
/** Carries the preference to pages a server draws beside the editor, such as the team console. */
var THEME_COOKIE = "zudo-composer-theme";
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
// src/hosted-teams/console/labels.ts
var teamsConsoleLabels = {
	productName: "zudo-composer",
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
	signInTitle: "Sign in",
	requestTitle: "Get a sign-in code",
	newCodeTitle: "Need a new code?",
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
	googleFailed: "Google sign-in did not complete. Choose an account with a verified email address or use a sign-in code.",
	googleSetupHint: "To connect Google, sign in with a method you already use or confirm a code after choosing Google. You can cancel and keep your current sign-in.",
	password: "Password",
	passwordSignIn: "Sign in with a password",
	passwordFailed: "The email address or password is incorrect.",
	passwordSetup: "Set or reset a password",
	passwordHint: "Use 15 to 128 characters. Spaces count.",
	passwordIntro: "First confirm your email with a new code. Saving your password signs you out on all devices.",
	passwordSent: "If this address is eligible, enter the new password code here within 15 minutes.",
	newPassword: "New password",
	passwordSaved: "Password saved. Sign in again.",
	sendProof: "Send confirmation code",
	cancel: "Cancel",
	refreshIntro: "Confirm your email again before connecting Google. Enter a new code here within five minutes.",
	refreshCode: "Send a new code",
	refreshVerify: "Confirm email",
	googleConnectFailed: "Google was not connected. Choose a Google account with the same verified email address that you use here. A connection to another account cannot be replaced.",
	linkTitle: "Connect Google to your existing account?",
	linkIntro: "You chose {email} on Google. If you use this address here, request a code and confirm to use Google for future sign-ins. This won’t create an account or replace an existing connection.",
	linkSent: "If this address can be connected, look for a new code in your email. Use it here within 10 minutes of choosing Google. No email? Wait a minute before requesting another code, or cancel and sign in by email.",
	linkConfirm: "Connect Google and sign in",
	linkCancel: "Cancel and return to sign-in",
	linkInvalid: "Couldn’t connect Google. Use the latest code for this request. If it expired or another account is already connected, cancel and sign in by email.",
	linkExpired: "This connection request expired or is no longer available. Sign in again to start over.",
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
	settingsSignIn: "To edit your profile or disconnect an app, sign out and sign in again.",
	profileTitle: "Profile",
	displayName: "Display name",
	displayNameHint: "1–80 characters. Other members see this name.",
	saveProfile: "Save profile",
	profileInvalid: "Enter a display name of 1–80 characters.",
	profileSaved: "Profile saved.",
	googleTitle: "Google sign-in",
	googleConnected: "Your Google account is connected. You can sign in with Google.",
	googleAvailable: "Choose a Google account with the verified address {email}. You can cancel and keep your current sign-in.",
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
	consentDestination: "Environment {environment} · Return to {host}",
	scopeNames: {
		"mcp:read": "Read workspace",
		"mcp:propose": "Propose edits",
		"mcp:edit": "Save drafts",
		"mcp:bulk": "Bulk changes",
		"mcp:lifecycle": "Entry status",
		"mcp:assets": "Assets",
		"mcp:publish": "Publish workspace",
		"mcp:audit": "Operation history",
		read: "Read",
		propose: "Propose",
		publish: "Publish"
	},
	scopeDescriptions: {
		"mcp:read": "Read permitted saved and published values and history",
		"mcp:propose": "Prepare changes for a person to review",
		"mcp:edit": "Create and edit permitted drafts directly without publishing",
		"mcp:bulk": "Stage multiple edits and save them after approval",
		"mcp:lifecycle": "Trash, restore or change publication status after approval",
		"mcp:assets": "Inspect permitted versions and stage private uploads with draft access",
		"mcp:publish": "Publish all pending changes to the CMS after administrator approval",
		"mcp:audit": "Read recent content operation summaries",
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
		"read-credential-revoked": "Read credential revoked",
		"content-published": "Content published"
	},
	forbiddenTitle: "Admins only",
	forbiddenIntro: "Only an admin of this project can open this page.",
	notFoundTitle: "Not found",
	notFoundIntro: "This page does not exist, or you do not have access to it."
};
var teamsConsoleLabelsJa = {
	productName: "zudo-composer",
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
	signInTitle: "サインイン",
	requestTitle: "サインインコードを受け取る",
	newCodeTitle: "新しいコードが必要なとき",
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
	googleFailed: "Googleでのサインインを完了できませんでした。確認済みのメールアドレスがあるアカウントを選ぶか、コードでサインインしてください。",
	googleSetupHint: "Googleを接続するには、いつもの方法でサインインするか、Googleを選んだ後にメールのコードで確認してください。キャンセルしても今までの方法を使えます。",
	password: "パスワード",
	passwordSignIn: "パスワードでサインイン",
	passwordFailed: "メールアドレスまたはパスワードが正しくありません。",
	passwordSetup: "パスワードを設定・再設定",
	passwordHint: "空白を含めて15〜128文字で入力してください。",
	passwordIntro: "新しいコードでメールアドレスを確認します。保存すると、すべての端末でサインアウトします。",
	passwordSent: "設定できる場合は確認コードが届きます。15分以内にこの画面で入力してください。",
	newPassword: "新しいパスワード",
	passwordSaved: "パスワードを保存しました。もう一度サインインしてください。",
	sendProof: "確認コードを送信",
	cancel: "キャンセル",
	refreshIntro: "Googleを接続する前に、メールアドレスを再確認します。新しいコードを5分以内にこの画面で入力してください。",
	refreshCode: "新しいコードを送信",
	refreshVerify: "メールアドレスを確認",
	googleConnectFailed: "Googleを接続できませんでした。登録済みのメールアドレスと同じ、確認済みのGoogleアカウントを選んでください。別のアカウントとの接続は上書きできません。",
	linkTitle: "登録済みのアカウントにGoogleを接続しますか？",
	linkIntro: "Googleで選んだアドレスは {email} です。登録済みのアドレスと同じ場合は、コードを受け取り、この画面で接続を確定してください。次回からGoogleでサインインできます。新規登録や接続の上書きは行いません。",
	linkSent: "接続できる場合は、メールでコードが届きます。Googleを選んでから10分以内にこの画面で入力してください。届かない場合は1分待ってから再送するか、キャンセルしてメールでサインインしてください。",
	linkConfirm: "Googleを接続してサインイン",
	linkCancel: "キャンセルしてサインインに戻る",
	linkInvalid: "接続できませんでした。今回届いた最新のコードを入力してください。期限切れの場合や別のアカウントに接続済みの場合は、キャンセルしてメールでサインインしてください。",
	linkExpired: "接続の手続きが期限切れか、すでに終了しています。もう一度サインインしてください。",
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
	settingsSignIn: "プロフィールを編集したりアプリの接続を解除したりするには、サインアウトしてからもう一度サインインしてください。",
	profileTitle: "プロフィール",
	displayName: "表示名",
	displayNameHint: "1〜80文字。ほかのメンバーに表示されます。",
	saveProfile: "プロフィールを保存",
	profileInvalid: "1〜80文字の表示名を入力してください。",
	profileSaved: "プロフィールを保存しました。",
	googleTitle: "Googleでのサインイン",
	googleConnected: "Googleアカウントが接続されています。Googleでサインインできます。",
	googleAvailable: "確認済みのアドレスが {email} と一致するGoogleアカウントを選んでください。キャンセルしても今までの方法を使えます。",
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
	consentDestination: "環境 {environment} ・ 戻り先 {host}",
	scopeNames: {
		"mcp:read": "ワークスペースの閲覧",
		"mcp:propose": "編集の提案",
		"mcp:edit": "下書きの保存",
		"mcp:bulk": "一括変更",
		"mcp:lifecycle": "公開状態の変更",
		"mcp:assets": "素材",
		"mcp:publish": "ワークスペースの公開",
		"mcp:audit": "操作履歴",
		read: "読み取り",
		propose: "提案",
		publish: "公開"
	},
	scopeDescriptions: {
		"mcp:read": "許可された下書き、公開内容と履歴を閲覧します。",
		"mcp:propose": "人が確認する変更案を作成します。",
		"mcp:edit": "許可された下書きを直接作成、編集します。公開はしません。",
		"mcp:bulk": "複数の変更を準備し、承認後に保存します。",
		"mcp:lifecycle": "承認後にゴミ箱への移動、復元、公開状態の変更を行います。",
		"mcp:assets": "許可された版を閲覧し、編集権限があれば非公開で仮保存します。",
		"mcp:publish": "管理者の承認後に保留中のすべての変更をCMSに公開します。",
		"mcp:audit": "最近のコンテンツ操作の概要を閲覧します。",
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
		"read-credential-revoked": "読み取り用認証情報の取り消し",
		"content-published": "コンテンツの公開"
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
// src/hosted-teams/console/icons.ts
var SHAPES = {
	"arrow-left": "m12 19-7-7 7-7M19 12H5",
	check: "M20 6 9 17l-5-5",
	"circle-alert": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 8v4M12 16h.01",
	"circle-check": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM16 9l-5.5 5.5L8 12",
	folders: "M20 5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2.5a1.5 1.5 0 0 1 1.2.6l.6.8a1.5 1.5 0 0 0 1.2.6zM3 8.268a2 2 0 0 0-1 1.738V19a2 2 0 0 0 2 2h11a2 2 0 0 0 1.732-1",
	"log-out": "m16 17 5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",
	mail: "m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
	pencil: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4",
	plus: "M5 12h14M12 5v14",
	settings: "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"
};
/** A decorative icon. A control that shows nothing else names itself. */
function consoleIcon(name, size = 16) {
	return html`<svg class="zc-teams-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${SHAPES[name]}"/></svg>`;
}
/** The product's mark, as in the editor's bar. */
function productMark() {
	return html`<span class="zc-teams-zmark"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.9" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h10L5 15h10"/></svg></span>`;
}
// src/hosted-teams/console/views.ts
/** `2026-12-26 05:38 JST`: the reader's own time where the context knows their zone, UTC elsewhere. */
function formatTime(seconds, context) {
	if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
	const moment = /* @__PURE__ */ new Date(seconds * 1e3);
	const part = Object.fromEntries(new Intl.DateTimeFormat(context?.locale ?? "en", {
		timeZone: context?.timeZone ?? "UTC",
		timeZoneName: "short",
		hourCycle: "h23",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit"
	}).formatToParts(moment).map(({ type, value }) => [type, value]));
	return html`<time datetime="${moment.toISOString()}"><span>${part.year}-${part.month}-${part.day}</span> <span>${part.hour}:${part.minute} ${part.timeZoneName}</span></time>`;
}
function roleLabel(role, labels) {
	return role === "admin" ? labels.roleAdmin : role === "member" ? labels.roleMember : labels.roleRevoked;
}
/** The focused error summary: the heading takes focus on load (autofocus, no script) and each item links to its field. */
function errorSummary(errors, labels) {
	if (!errors.length) return null;
	return html`<div class="zc-teams-alert zc-teams-alert--error" role="alert" aria-labelledby="error-summary-title">
${consoleIcon("circle-alert", 18)}
<div><h2 id="error-summary-title" class="zc-teams-alert__title" tabindex="-1" autofocus>${labels.errorSummaryTitle}</h2>
<ul class="zc-teams-alert__list">${errors.map((error) => html`<li>${error.field ? html`<a href="#${error.field}">${error.message}</a>` : error.message}</li>`)}</ul></div>
</div>`;
}
/** What just happened, in one line. */
function notice(text, id) {
	if (!text) return null;
	return html`<div class="zc-teams-alert zc-teams-alert--notice" role="status">${consoleIcon("circle-check", 18)}<p${id ? html` id="${id}"` : null}>${text}</p></div>`;
}
function field(options, errors) {
	const error = errors.find((candidate) => candidate.field === options.id);
	const described = [
		options.describedBy,
		options.hint && `${options.id}-hint`,
		error && `${options.id}-error`
	].filter(Boolean).join(" ");
	return html`<div class="zc-teams-field${error ? " zc-teams-field--invalid" : ""}">
<label class="zc-teams-field__label" for="${options.id}">${options.label}</label>
<input class="zc-teams-input" id="${options.id}" name="${options.name}" type="${options.type ?? "text"}" value="${options.value ?? ""}"${described ? html` aria-describedby="${described}"` : null}${error ? html` aria-invalid="true"` : null}${options.autocomplete ? html` autocomplete="${options.autocomplete}"` : null}${options.required ? html` required` : null}${options.maxlength ? html` maxlength="${options.maxlength}"` : null}${options.verbatim ? html` autocapitalize="none" autocorrect="off" spellcheck="false"` : null}${options.autofocus ? html` autofocus` : null}>
${options.hint && html`<p class="zc-teams-field__hint" id="${options.id}-hint">${options.hint}</p>`}
${error && html`<p class="zc-teams-field__error" id="${options.id}-error">${error.message}</p>`}
</div>`;
}
function documentView(props, context) {
	const { labels, theme } = context;
	const current = (nav) => props.nav === nav ? html` aria-current="page"` : null;
	return html`<!doctype html>
<html lang="${context.locale}"${theme ? html` data-theme="${theme}"` : null}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="${theme ?? "light dark"}">
<title>${props.title} · ${labels.productName}</title>
<link rel="stylesheet" href="${context.stylesheetHref}">
</head>
<body class="zc-teams">
<a class="zc-teams-skip" href="#main">${labels.skipToContent}</a>
<header class="zc-teams-bar">
<div class="zc-teams-brand">${productMark()}<b>${labels.productName}</b></div>
${props.viewer && html`<span class="zc-teams-sep"></span>
<nav class="zc-teams-nav" aria-label="${labels.mainNavigation}">
<a class="zc-teams-nav__link" href="${context.href("/")}"${current("projects")}>${consoleIcon("folders", 18)}${labels.projects}</a>
<a class="zc-teams-nav__link" href="${context.href("/settings")}"${current("settings")}>${consoleIcon("settings", 18)}${labels.settings}</a>
</nav>
<form class="zc-teams-bar__end" method="post" action="${context.href("/signout")}"><button class="zc-button zc-button--ghost" type="submit">${consoleIcon("log-out")}<span class="zc-teams-bar__word">${labels.signOut}</span></button></form>`}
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
	const codeFirst = props.sent || props.errors.some((error) => error.field === "code");
	const primary = (first) => first ? " zc-button--primary" : "";
	const request = html`<section class="zc-teams-panel__part" aria-labelledby="request-title">
<h2 class="zc-teams-section__title" id="request-title">${codeFirst ? labels.newCodeTitle : labels.requestTitle}</h2>
<p class="zc-teams-section__intro">${labels.signInIntro}</p>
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
		verbatim: true
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${primary(!codeFirst)}" type="submit">${consoleIcon("mail")}${labels.sendCode}</button></div>
</form>
${props.google && html`<p class="zc-teams-divider"><span>${labels.or}</span></p>
<p class="zc-teams-section__intro" id="google-setup">${labels.googleSetupHint}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/google")}">${backField(props.back)}<div class="zc-teams-actions"><button class="zc-button" type="submit" aria-describedby="google-setup">${labels.signInWithGoogle}</button></div></form>`}
</section>`;
	const code = html`<section class="zc-teams-panel__part" aria-labelledby="code-title">
<h2 class="zc-teams-section__title" id="code-title">${labels.codeTitle}</h2>
<p class="zc-teams-section__intro">${labels.codeIntro}</p>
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
		verbatim: true,
		autofocus: props.sent && !props.errors.length,
		describedBy: props.sent ? "code-sent" : void 0
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${primary(codeFirst)}" type="submit">${labels.verifyCode}</button></div>
</form>
</section>`;
	return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.signInTitle}</h1></div>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
${props.sent && notice(labels.codeSent, "code-sent")}
${codeFirst ? [code, request] : [request, code]}
${props.passwords && html`<div class="zc-teams-panel__part"><div class="zc-teams-actions">
<a class="zc-button" href="${href("/signin/password")}${props.back ? "?back=" + encodeURIComponent(props.back) : ""}">${labels.passwordSignIn}</a>
<a href="${href("/signin/reset")}${props.back ? "?back=" + encodeURIComponent(props.back) : ""}">${labels.passwordSetup}</a>
</div></div>`}
</div></div>`;
}
function linkView(link, sent, invalid, { href, labels }) {
	const errors = invalid ? [{
		field: "code",
		message: labels.linkInvalid
	}] : [];
	const attempt = html`<input type="hidden" name="attempt" value="${link.id}">`;
	const action = href("/signin/link");
	return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.linkTitle}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part">
<p class="zc-teams-section__intro">${fill(labels.linkIntro, { email: link.email })}</p>
${sent && html`${notice(labels.linkSent, "link-sent")}
<form class="zc-teams-form" method="post" action="${action}">
${attempt}
${field({
		id: "code",
		name: "code",
		label: labels.code,
		hint: labels.codeHint,
		autocomplete: "one-time-code",
		required: true,
		maxlength: 64,
		verbatim: true,
		autofocus: !invalid,
		describedBy: "link-sent"
	}, errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit" name="action" value="confirm">${labels.linkConfirm}</button></div>
</form>`}
<form class="zc-teams-form" method="post" action="${action}">
${attempt}
<div class="zc-teams-actions">
<button class="zc-button${sent ? "" : " zc-button--primary"}" type="submit" name="action" value="send">${sent ? labels.resend : labels.sendCode}</button>
<button class="zc-button zc-button--ghost" type="submit" name="action" value="cancel">${labels.linkCancel}</button>
</div>
</form>
</section></div></div>`;
}
var projectMark = (name) => html`<span class="zc-teams-pmark" aria-hidden="true">${[...name.trim()][0]?.toUpperCase()}</span>`;
var named = (text) => html`<span class="zc-teams-visually-hidden"> (${text})</span>`;
function dashboard(props, { labels, href }) {
	return html`<div class="zc-teams-head"><h1 class="zc-teams-title" id="projects-title">${labels.dashboardTitle}</h1></div>
<p class="zc-teams-intro">${labels.dashboardIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
${props.projects.length ? html`<table class="zc-teams-table" aria-labelledby="projects-title">
<thead><tr><th scope="col">${labels.projectName}</th><th scope="col">${labels.role}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.projects.map((project) => html`<tr>
<th scope="row"><div class="zc-teams-project">${projectMark(project.name)}<span><span class="zc-teams-strong">${project.name}</span> <span class="zc-teams-mono">${project.id}</span></span></div></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${project.role}">${roleLabel(project.role, labels)}</span></td>
<td class="zc-teams-table__actions" data-label="${labels.actions}"><div class="zc-teams-inline">
${project.role === "admin" && html`<a class="zc-button zc-button--small" href="${href(`/projects/${project.id}/members`)}">${labels.members}${named(project.name)}</a>
<a class="zc-button zc-button--small" href="${href(`/projects/${project.id}/audit`)}">${labels.audit}${named(project.name)}</a>`}
${project.editorHref && html`<a class="zc-button zc-button--small zc-button--primary" href="${project.editorHref}">${consoleIcon("pencil", 14)}${labels.openEditor}${named(project.name)}</a>`}
</div></td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noProjects}</p>`}
${props.canCreateProject && html`<section class="zc-teams-section" aria-labelledby="create-title">
<h2 class="zc-teams-section__title" id="create-title">${labels.createProjectTitle}</h2>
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
		verbatim: true,
		autocomplete: "off"
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${consoleIcon("plus")}${labels.createProject}</button></div>
</form>
</section>`}`;
}
function connectedAppsTable(apps, context) {
	const { labels } = context;
	if (!apps.length) return html`<p class="zc-teams-empty">${labels.connectedAppsEmpty}</p>`;
	return html`<table class="zc-teams-table" aria-labelledby="apps-title">
<thead><tr><th scope="col">${labels.appName}</th><th scope="col">${labels.appScopes}</th><th scope="col">${labels.appLastUsed}</th><th scope="col">${labels.appExpires}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${apps.map((app) => html`<tr>
<th scope="row"><span class="zc-teams-strong">${app.name}</span><br><span class="zc-teams-muted">${labels.appProject}: ${app.projectName ? `${app.projectName} (${app.projectId})` : app.projectId}</span></th>
<td data-label="${labels.appScopes}">${app.scopes.map((scope) => labels.scopeNames[scope] ?? scope).join(", ")}</td>
<td data-label="${labels.appLastUsed}">${formatTime(app.lastUsed, context) ?? labels.never}</td>
<td data-label="${labels.appExpires}">${formatTime(app.expires, context) ?? labels.never}</td>
<td class="zc-teams-table__actions" data-label="${labels.actions}">${app.revokeAction && /^\/(?![/\\])/.test(app.revokeAction) && html`<form method="post" action="${app.revokeAction}"><input type="hidden" name="grant" value="${app.id}"><button class="zc-button zc-button--small zc-button--danger" type="submit">${labels.revokeApp}${named(app.name)}</button></form>`}</td>
</tr>`)}</tbody>
</table>`;
}
function settings(props, context) {
	const { labels, href } = context;
	return html`<div class="zc-teams-head"><h1 class="zc-teams-title">${labels.settingsTitle}</h1></div>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
<section class="zc-teams-section" id="profile" aria-labelledby="profile-title">
<h2 class="zc-teams-section__title" id="profile-title">${labels.profileTitle}</h2>
<p class="zc-teams-section__intro">${labels.email}: <span class="zc-teams-strong">${props.viewer.email}</span></p>
${props.readOnly ? html`<p class="zc-teams-section__intro">${labels.displayName}: <span class="zc-teams-strong">${props.viewer.name}</span></p>
<p class="zc-teams-section__intro">${labels.settingsSignIn}</p>` : html`<form class="zc-teams-form zc-teams-form--row" method="post" action="${href("/settings/profile")}" novalidate>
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
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${consoleIcon("check")}${labels.saveProfile}</button></div>
</form>`}
</section>
${props.passwords && html`<section class="zc-teams-section"><h2 class="zc-teams-section__title">${labels.password}</h2>
<div class="zc-teams-form"><div class="zc-teams-actions"><a class="zc-button" href="${href("/settings/password")}">${labels.passwordSetup}</a></div></div></section>`}
${props.google !== "disabled" && html`<section class="zc-teams-section" id="google" aria-labelledby="google-title">
<h2 class="zc-teams-section__title" id="google-title">${labels.googleTitle}</h2>
${props.google === "connected" ? html`<p class="zc-teams-section__intro">${labels.googleConnected}</p>` : props.confirmation ? html`<p class="zc-teams-section__intro">${fill(labels.googleAvailable, { email: props.viewer.email })}</p>
<form class="zc-teams-form" method="post" action="${href("/settings/google")}">
<input type="hidden" name="confirmation" value="${props.confirmation}">
<div class="zc-teams-actions"><button class="zc-button" type="submit" name="action" value="connect">${labels.connectGoogle}</button>
<a class="zc-button zc-button--ghost" href="${href("/")}">${labels.cancel}</a></div></form>` : html`<p class="zc-teams-section__intro">${labels.refreshIntro}</p>
<div class="zc-teams-form"><div class="zc-teams-actions"><a class="zc-button" href="${href("/settings/google")}">${labels.connectGoogle}</a></div></div>`}
</section>`}
<section class="zc-teams-section" id="apps" aria-labelledby="apps-title">
<h2 class="zc-teams-section__title" id="apps-title">${labels.connectedAppsTitle}</h2>
${connectedAppsTable(props.readOnly ? props.connectedApps.map((app) => ({
		...app,
		revokeAction: void 0
	})) : props.connectedApps, context)}
</section>
<section class="zc-teams-section" id="signout" aria-labelledby="signout-title">
<h2 class="zc-teams-section__title" id="signout-title">${labels.signOutTitle}</h2>
<p class="zc-teams-section__intro">${labels.signOutIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signout")}"><div class="zc-teams-actions"><button class="zc-button" type="submit">${consoleIcon("log-out")}${labels.signOut}</button></div></form>
</section>`;
}
/** A project page's frame: the project, the way to its editor, and the tabs this viewer may open. `current` is the href of the open tab. */
function projectHeader(project, current, { labels, href }) {
	const base = `/projects/${project.id}`;
	const forAdmins = [{
		label: labels.members,
		href: href(`${base}/members`)
	}, {
		label: labels.audit,
		href: href(`${base}/audit`)
	}];
	const tabs = [...project.role === "admin" ? forAdmins : [], ...project.links ?? []];
	return html`<div class="zc-teams-head">
<a class="zc-teams-back" href="${href("/")}" title="${labels.back}">${consoleIcon("arrow-left", 18)}<span class="zc-teams-visually-hidden">${labels.back}</span></a>
<p class="zc-teams-project">${projectMark(project.name)}<b>${project.name}</b><span class="zc-teams-mono">${project.id}</span></p>
${project.editorHref && html`<a class="zc-button zc-button--primary" href="${project.editorHref}">${consoleIcon("pencil")}${labels.openEditor}</a>`}
</div>
${tabs.length > 0 && html`<nav class="zc-teams-tabs" aria-label="${labels.projectNavigation}">
${tabs.map((tab) => html`<a class="zc-teams-tabs__link" href="${tab.href}"${tab.href === current ? html` aria-current="page"` : null}>${tab.label}</a>`)}
</nav>`}`;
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
	return html`${projectHeader(props.project, href(`${base}/members`), context)}
<h1 class="zc-teams-title" id="members-title">${labels.membersTitle}</h1>
<p class="zc-teams-intro">${labels.membersIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
<table class="zc-teams-table" id="members" aria-labelledby="members-title">
<thead><tr><th scope="col">${labels.name}</th><th scope="col">${labels.role}</th><th scope="col">${labels.google}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.members.map((member) => {
		const self = member.userId === props.viewer.userId;
		const selectId = `role-${member.userId}`;
		return html`<tr>
<th scope="row"><span class="zc-teams-strong">${member.name}</span>${self && html` <span class="zc-teams-muted">${labels.you}</span>`}<br><span class="zc-teams-muted">${member.email}</span></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${member.role}">${roleLabel(member.role, labels)}</span></td>
<td data-label="${labels.google}">${member.google ? labels.yes : labels.no}</td>
<td class="zc-teams-table__actions" data-label="${labels.actions}">${member.role === "revoked" ? null : html`<div class="zc-teams-inline">
<form class="zc-teams-inline" method="post" action="${href(`${base}/role`)}">
<input type="hidden" name="user" value="${member.userId}">
<label class="zc-teams-visually-hidden" for="${selectId}">${fill(labels.roleFor, { name: member.name })}</label>
<select class="zc-teams-select" id="${selectId}" name="role">
<option value="admin"${member.role === "admin" ? html` selected` : null}>${labels.roleAdmin}</option>
<option value="member"${member.role === "member" ? html` selected` : null}>${labels.roleMember}</option>
</select>
<button class="zc-button zc-button--small" type="submit">${labels.changeRole}${named(member.name)}</button>
</form>
<a class="zc-button zc-button--small zc-button--danger" href="${href(`${base}/members/${member.userId}/revoke`)}">${labels.revoke}${named(member.name)}</a>
</div>`}</td>
</tr>`;
	})}</tbody>
</table>
<section class="zc-teams-section" id="invite" aria-labelledby="invite-title">
<h2 class="zc-teams-section__title" id="invite-title">${labels.inviteTitle}</h2>
<p class="zc-teams-section__intro">${labels.inviteIntro}</p>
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
		verbatim: true
	}, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${consoleIcon("mail")}${labels.invite}</button></div>
</form>
</section>
<section class="zc-teams-section" id="invitations" aria-labelledby="invitations-title">
<h2 class="zc-teams-section__title" id="invitations-title">${labels.invitationsTitle}</h2>
${props.invitations.length ? html`<table class="zc-teams-table" aria-labelledby="invitations-title">
<thead><tr><th scope="col">${labels.email}</th><th scope="col">${labels.status}</th><th scope="col">${labels.expires}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.invitations.map((row) => {
		const target = fill(labels.invitationFor, { email: row.email });
		const reference = html`<input type="hidden" name="id" value="${row.id}"><input type="hidden" name="generation" value="${String(row.generation)}">`;
		return html`<tr>
<th scope="row">${row.email}${row.issuerName && html`<br><span class="zc-teams-muted">${labels.issuedBy}: ${row.issuerName}</span>`}</th>
<td data-label="${labels.status}"><span><span class="zc-teams-state zc-teams-state--${row.status}">${invitationStatus(row, labels)}</span><br><span class="zc-teams-muted">${labels.delivery}: ${handoffLabel(row, labels)}</span></span></td>
<td data-label="${labels.expires}">${formatTime(row.expires, context)}</td>
<td class="zc-teams-table__actions" data-label="${labels.actions}">${row.status === "accepted" ? null : html`<div class="zc-teams-inline">
<form method="post" action="${href(`${base}/resend`)}">${reference}<button class="zc-button zc-button--small" type="submit">${labels.resend}${named(target)}</button></form>
${row.status === "pending" && html`<form method="post" action="${href(`${base}/cancel`)}">${reference}<button class="zc-button zc-button--small zc-button--danger" type="submit">${labels.cancelInvitation}${named(target)}</button></form>`}
</div>`}</td>
</tr>`;
	})}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noInvitations}</p>`}
</section>`;
}
function confirmRevoke(props, { labels, href }) {
	const base = `/projects/${props.project.id}`;
	return html`<div class="zc-teams-narrow"><section class="zc-teams-panel" aria-labelledby="revoke-title">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title" id="revoke-title" tabindex="-1" autofocus>${labels.revokeTitle}</h1></div>
<div class="zc-teams-panel__part">
<p>${fill(labels.revokeIntro, {
		name: props.member.name,
		email: props.member.email,
		project: props.project.name
	})}</p>
<form class="zc-teams-panel__foot" method="post" action="${href(`${base}/revoke`)}">
<input type="hidden" name="user" value="${props.member.userId}">
<a class="zc-button" href="${href(`${base}/members`)}">${labels.keepAccess}</a>
<button class="zc-button zc-button--danger" type="submit">${labels.confirmRevoke}</button>
</form>
</div>
</section></div>`;
}
/** Digests identify a published version; their start is enough to tell two apart. */
var auditSubject = (subject) => /^[a-f0-9]{64}$/.test(subject) ? html`<span class="zc-teams-mono" title="${subject}">${subject.slice(0, 12)}</span>` : html`<span class="zc-teams-muted">${subject}</span>`;
function audit(props, context) {
	const { labels, href } = context;
	return html`${projectHeader(props.project, href(`/projects/${props.project.id}/audit`), context)}
<h1 class="zc-teams-title" id="audit-title">${labels.auditTitle}</h1>
<p class="zc-teams-intro">${labels.auditIntro}</p>
${props.entries.length ? html`<table class="zc-teams-table" aria-labelledby="audit-title">
<thead><tr><th scope="col">${labels.when}</th><th scope="col">${labels.event}</th><th scope="col">${labels.actor}</th><th scope="col">${labels.subject}</th></tr></thead>
<tbody>${props.entries.map((entry) => html`<tr>
<td data-label="${labels.when}">${formatTime(entry.recorded, context)}</td>
<th scope="row" data-label="${labels.event}">${labels.events[entry.event] ?? entry.event}</th>
<td data-label="${labels.actor}"><span class="zc-teams-muted">${entry.actor}</span></td>
<td data-label="${labels.subject}">${auditSubject(entry.subject)}</td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noAudit}</p>`}
${(props.olderHref || props.newestHref) && html`<nav class="zc-teams-inline" aria-label="${labels.auditTitle}">
${props.newestHref && html`<a class="zc-button zc-button--small" href="${props.newestHref}">${labels.newest}</a>`}
${props.olderHref && html`<a class="zc-button zc-button--small" href="${props.olderHref}">${labels.older}</a>`}
</nav>`}`;
}
/** A page that only says one thing. */
function message(title, text, { labels, href }, back = true) {
	return html`<div class="zc-teams-narrow"><div class="zc-teams-message">
<h1 class="zc-teams-message__title">${title}</h1>
<p>${text}</p>
${back && html`<p><a class="zc-button" href="${href("/")}">${labels.back}</a></p>`}
</div></div>`;
}
function refusal(props, context) {
	const { labels } = context;
	return props.status === 403 ? message(labels.forbiddenTitle, labels.forbiddenIntro, context, !!props.viewer) : message(labels.notFoundTitle, labels.notFoundIntro, context, !!props.viewer);
}
function consent(props, { labels }) {
	const errors = props.message ? [{
		message: labels.consentNothingSelected,
		field: `scope-${props.scopes[0]?.scope ?? ""}`
	}] : [];
	return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.consentTitle}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part" aria-labelledby="consent-app">
<h2 class="zc-teams-section__title" id="consent-app">${props.clientId}</h2>
<p class="zc-teams-section__intro">${fill(labels.consentIntro, {
		client: props.clientId,
		name: props.person.name,
		email: props.person.email,
		project: props.project.name
	})}</p>
<p class="zc-teams-section__intro">${labels.consentResource}: <span class="zc-teams-mono">${props.resource}</span></p>
${props.authoring && html`<p class="zc-teams-section__intro">${fill(labels.consentDestination ?? "{environment} · {host}", {
		environment: props.authoring.environment,
		host: props.authoring.returnHost
	})}</p>`}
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
</div></div>`;
}
function oauthMessage(props, context) {
	return message(props.title, props.message, context);
}
function connections(props, context) {
	const { labels } = context;
	return html`<div class="zc-teams-head"><h1 class="zc-teams-title" id="apps-title">${labels.connectedAppsTitle}</h1></div>
<p class="zc-teams-intro">${props.person.email}</p>
${notice(props.revoked ? labels.appRevoked : null)}
${connectedAppsTable(props.connectedApps, context)}`;
}
/** The built-in views. Pass a subset of replacements as `views` to `createTeamsConsole`. */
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
function passwordView(props, { labels, href }) {
	const { mode, viewer, email, errors } = props;
	const login = mode === "login";
	const action = href(viewer ? "/settings/password" : login ? "/signin/password" : "/signin/reset");
	const back = props.back ? "?back=" + encodeURIComponent(props.back) : "";
	const title = login ? labels.passwordSignIn : labels.passwordSetup;
	return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${title}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part">
${!login && html`<p class="zc-teams-section__intro">${labels.passwordIntro}</p>`}
${mode === "replace" && notice(labels.passwordSent, "reset-sent")}
<form method="post" action="${action}" class="zc-teams-form" novalidate>
${backField(props.back)}
${props.binding && html`<input type="hidden" name="binding" value="${props.binding}">`}
${viewer || mode === "replace" ? html`<p class="zc-teams-section__intro">${email}</p><input type="hidden" name="email" value="${email}" autocomplete="username">` : field({
		id: "email",
		name: "email",
		type: "email",
		label: labels.email,
		value: email,
		autocomplete: "username",
		required: true,
		verbatim: true
	}, errors)}
${mode === "replace" && field({
		id: "code",
		name: "code",
		label: labels.code,
		autocomplete: "one-time-code",
		verbatim: true,
		required: true,
		autofocus: !errors.length,
		describedBy: "reset-sent"
	}, errors)}
${mode !== "request" && field({
		id: "password",
		name: "password",
		type: "password",
		label: login ? labels.password : labels.newPassword,
		autocomplete: login ? "current-password" : "new-password",
		hint: login ? void 0 : labels.passwordHint,
		required: true
	}, errors)}
<div class="zc-teams-actions"><button type="submit" class="zc-button zc-button--primary" name="action" value="${mode}">${mode === "request" ? labels.sendProof : title}</button>
<a class="zc-button zc-button--ghost" href="${href(viewer ? "/settings" : "/signin" + back)}">${labels.cancel}</a></div>
${login && html`<a href="${href("/signin/reset" + back)}">${labels.passwordSetup}</a>`}
</form>
${mode === "replace" && html`<form class="zc-teams-form" method="post" action="${action}">
${backField(props.back)}
${props.binding && html`<input type="hidden" name="binding" value="${props.binding}">`}
<input type="hidden" name="email" value="${email}">
<div class="zc-teams-actions"><button class="zc-button" type="submit" name="action" value="request">${labels.refreshCode}</button></div>
</form>`}
</section></div></div>`;
}
function refreshView(viewer, binding, sent, invalid, { href, labels }) {
	const errors = invalid ? [{
		field: "code",
		message: labels.codeInvalid
	}] : [];
	const action = href("/settings/google");
	const hidden = html`<input type="hidden" name="binding" value="${binding}">`;
	return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.googleTitle}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part">
<p class="zc-teams-section__intro">${labels.refreshIntro} ${viewer.email}</p>
${sent && html`${notice(labels.codeSent, "code-sent")}
<form class="zc-teams-form" method="post" action="${action}">${hidden}
${field({
		id: "code",
		name: "code",
		label: labels.code,
		autocomplete: "one-time-code",
		required: true,
		verbatim: true,
		autofocus: !invalid,
		describedBy: "code-sent"
	}, errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" name="action" value="verify">${labels.refreshVerify}</button></div></form>`}
<form class="zc-teams-form" method="post" action="${action}">${hidden}
<div class="zc-teams-actions"><button class="zc-button" name="action" value="send">${labels.refreshCode}</button>
<a class="zc-button zc-button--ghost" href="${href("/settings")}">${labels.cancel}</a></div></form>
</section></div></div>`;
}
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
/** What the pages follow of the reader: the appearance they chose in the editor, and their time zone as Cloudflare sees it. */
function readerOf(request) {
	const theme = (request.headers.get("Cookie") ?? "").split(";").map((pair) => pair.trim().split("=")).find(([name]) => name === THEME_COOKIE)?.[1];
	const timeZone = request.cf?.timezone;
	const reader = theme === "light" || theme === "dark" ? { theme } : {};
	if (typeof timeZone !== "string") return reader;
	try {
		new Intl.DateTimeFormat("en", { timeZone });
		return {
			...reader,
			timeZone
		};
	} catch {
		return reader;
	}
}
async function readForm(request) {
	if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
	const text = await readCapped(request, MAX_FORM_LENGTH);
	return text === null || text === TOO_LARGE ? null : new URLSearchParams(text);
}
function createTeamsConsole(options = {}) {
	const passwords = options.passwords;
	const healthy = async (env) => passwords === void 0 || await teamsReady(env, { passwords });
	const network = (request) => options.trustedNetwork ? options.trustedNetwork(request) : "installation";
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
	const contextFor = (request) => ({
		labels,
		locale: options.locale ?? "en",
		href,
		stylesheetHref,
		...readerOf(request)
	});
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
	function page(context, status, title, body, viewer, nav, google = false) {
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
	/** Signing in leads back to the page someone wanted to see. */
	const toSignIn = (request, home = false) => {
		const { pathname, search } = new URL(request.url);
		return redirect(home || request.method !== "GET" && request.method !== "HEAD" ? "/signin" : `/signin?back=${encodeURIComponent(pathname + search)}`);
	};
	const refusalPage = (context, status, viewer) => page(context, status, status === 403 ? labels.forbiddenTitle : labels.notFoundTitle, views.refusal({
		viewer,
		status
	}, context), viewer, null);
	function signInPage(context, status, url, errors = [], values = {}, env, back = null) {
		const failure = url.searchParams.get("google");
		const googleErrors = failure === "failed" ? [{ message: labels.googleFailed }] : failure === "expired" ? [{ message: labels.linkExpired }] : [];
		const google = !!env && googleEnabled(env);
		const body = views.signIn({
			passwords: !!passwords,
			sent: url.searchParams.get("sent") === "1",
			google,
			errors: [...googleErrors, ...errors],
			notice: passwords && url.searchParams.get("password") === "saved" ? labels.passwordSaved : noticeFrom(url),
			values,
			back
		}, context);
		return page(context, status, labels.signInTitle, body, null, null, google);
	}
	const editorHref = (projectId) => safeEditorHref(options.editorHref?.(projectId));
	async function dashboardPage(context, status, url, env, viewer, errors = [], values = {}) {
		const projects = (await listProjects(env.DB, viewer.userId)).map((project) => ({
			...project,
			editorHref: editorHref(project.id)
		}));
		const body = views.dashboard({
			viewer,
			projects,
			canCreateProject: await canCreateProject(env.DB, viewer.userId),
			errors,
			notice: noticeFrom(url),
			values
		}, context);
		return page(context, status, labels.dashboardTitle, body, viewer, "projects");
	}
	async function settingsPage(context, status, url, env, viewer, errors = [], values = {}) {
		const googleErrors = url.searchParams.get("google") === "failed" ? [{
			message: labels.googleConnectFailed,
			field: "google"
		}] : [];
		const apps = await connectedApps(env, viewer);
		const google = await googleStatus(env, viewer.userId);
		const confirmation = google === "available" ? await googleConnectionProof(env, viewer) : null;
		const readOnly = !confirmation && !await freshSession(env, viewer);
		const body = views.settings({
			viewer,
			google,
			confirmation,
			readOnly,
			passwords: !!passwords,
			connectedApps: apps,
			errors: [...googleErrors, ...errors],
			notice: noticeFrom(url),
			values
		}, context);
		return page(context, status, labels.settingsTitle, body, viewer, "settings", !!confirmation);
	}
	/** The project as this viewer sees it, or the page that turns them away. */
	async function admitted(context, env, viewer, projectId, minRole) {
		const role = validProjectId(projectId) ? await projectRole(env.DB, viewer.userId, projectId) : null;
		if (role !== "admin" && role !== "member") return refusalPage(context, 404, viewer);
		if (role !== "admin" && minRole === "admin") return refusalPage(context, 403, viewer);
		const project = await env.DB.prepare("SELECT id, name FROM team_projects WHERE id=?").bind(projectId).first();
		if (!project) return refusalPage(context, 404, viewer);
		const links = (options.projectLinks?.(projectId, role) ?? []).filter((link) => typeof link.label === "string" && link.label.trim() !== "" && typeof link.href === "string" && link.href.length <= 2048 && /^\/(?![/\\])\S*$/.test(link.href));
		return {
			id: project.id,
			name: project.name,
			role,
			editorHref: editorHref(project.id),
			links
		};
	}
	async function membersPage(context, status, url, env, viewer, project, errors = [], values = {}) {
		const [listed, invitations] = await Promise.all([listMembers(env, viewer.userId, project.id), listInvitations(env, viewer.userId, project.id)]);
		if (!listed.ok || !invitations.ok) return refusalPage(context, 403, viewer);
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
		return page(context, status, `${labels.membersTitle} · ${project.name}`, body, viewer, "projects");
	}
	async function auditPage(context, url, env, viewer, project) {
		const limit = 50;
		const beforeParam = url.searchParams.get("before");
		const before = beforeParam && /^\d{1,15}$/.test(beforeParam) ? Number(beforeParam) : void 0;
		const read = await readAudit(env, viewer.userId, project.id, {
			before,
			limit
		});
		if (!read.ok) return refusalPage(context, 403, viewer);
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
		return page(context, 200, `${labels.auditTitle} · ${project.name}`, body, viewer, "projects");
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
	async function projectRoute(context, request, url, env, viewer, rest) {
		const match = /^\/projects\/([^/]+)\/(members|audit|invite|resend|cancel|role|revoke)$/.exec(rest) ?? /^\/projects\/([^/]+)\/members\/([a-f0-9]{32})\/(revoke)$/.exec(rest);
		if (!match) return null;
		const projectId = match[1];
		const action = match[3] === "revoke" && match.length === 4 && /^[a-f0-9]{32}$/.test(match[2]) ? "confirm-revoke" : match[2];
		const project = await admitted(context, env, viewer, projectId, "admin");
		if (project instanceof Response) return project;
		if ((action === "members" || action === "audit" || action === "confirm-revoke") !== (request.method === "GET" || request.method === "HEAD")) return bare(405);
		if (action === "members") return membersPage(context, 200, url, env, viewer, project);
		if (action === "audit") return auditPage(context, url, env, viewer, project);
		if (action === "confirm-revoke") {
			const listed = await listMembers(env, viewer.userId, project.id);
			const member = listed.ok ? listed.value.find((row) => row.userId === match[2] && row.role !== "revoked") : void 0;
			if (!member) return refusalPage(context, 404, viewer);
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
			return page(context, 200, labels.revokeTitle, body, viewer, "projects");
		}
		const form = await readForm(request);
		if (!form) return bare(400);
		const members = `/projects/${project.id}/members`;
		const finish = async (result, notice, fieldId, invalid, values = {}, anchor = "") => {
			if (result.ok) return redirect(`${members}?notice=${notice}${anchor}`);
			if (result.reason === "forbidden") return refusalPage(context, 403, viewer);
			const message = result.reason === "conflict" && action === "invite" ? labels.inviteConflict : refusalMessage(result.reason, invalid);
			return membersPage(context, refusalCode(result.reason), url, env, viewer, project, [{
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
		if (url.pathname === "/api/auth/callback/google") return !await healthy(env) ? bare(503) : withSecurity(await handleGoogleCallback(request, env, googleOptions, href("/signin/link")));
		let rest;
		if (basePath === "") rest = url.pathname;
		else if (url.pathname === basePath) rest = "/";
		else if (url.pathname.startsWith(basePath + "/")) rest = url.pathname.slice(basePath.length);
		else return null;
		const get = request.method === "GET" || request.method === "HEAD";
		const post = request.method === "POST";
		const context = contextFor(request);
		if (rest === "/console.css" && options.stylesheet !== void 0) return get ? consoleStylesheetResponse(options.stylesheet) : bare(405);
		if (!(rest === "/" || rest === "/signin" || rest.startsWith("/signin/") || rest === "/signout" || rest === "/google-failed" || rest === "/settings" || rest.startsWith("/settings/") || rest === "/projects" || rest.startsWith("/projects/"))) return null;
		if (!await healthy(env)) return bare(503);
		if (!get && !post) return bare(405);
		if (!sameOrigin(request, env)) return bare(403);
		const backOf = (value) => safeReturnPath(value, env.AUTH_ORIGIN, "") || null;
		const delivery = { waitUntil: (promise) => executionContext ? executionContext.waitUntil(promise) : void promise.catch(() => void 0) };
		if (rest === "/signin/password" || rest === "/signin/reset" || rest === "/settings/password") {
			if (!passwords) return bare(404);
			try {
				const viewer = await resolveIdentity(request, env);
				if (rest === "/settings/password" ? !viewer : !!viewer) return viewer ? redirect("/settings") : toSignIn(request);
				const login = rest === "/signin/password";
				const form = post ? await readForm(request) : null;
				if (post && (!form || [...form.keys()].some((key) => form.getAll(key).length !== 1))) return bare(400);
				const binding = viewer ? await hmacSign(env.AUTH_SECRET, "password-set", viewer.sessionId) : void 0;
				if (viewer && form && !await hmacVerify(env.AUTH_SECRET, "password-set", viewer.sessionId, form.get("binding") ?? "")) return bare(403);
				const back = backOf(form ? form.get("back") : url.searchParams.get("back"));
				const email = viewer?.email ?? normalizeEmail(form?.get("email")) ?? "";
				const render = (mode, errors = []) => page(context, errors.length ? 400 : 200, login ? labels.passwordSignIn : labels.passwordSetup, passwordView({
					mode,
					viewer,
					email,
					errors,
					back,
					binding
				}, context), viewer, viewer ? "settings" : null);
				if (!form) return render(login ? "login" : "request");
				if (!email) return render(login ? "login" : "request", [{
					field: "email",
					message: labels.emailInvalid
				}]);
				const password = form.get("password");
				if (login) {
					const cookie = await passwordLogin(env, passwords, email, password, network(request));
					return cookie ? withSecurity(seeOther(back ?? href("/?notice=signed-in"), [cookie])) : render("login", [{
						field: "password",
						message: labels.passwordFailed
					}]);
				}
				const browser = resetBrowser(request, env);
				const proof = {
					email,
					viewer,
					token: browser.token,
					network: network(request)
				};
				if (form.get("action") === "request") {
					await issuePasswordCode(env, proof, delivery);
					const response = render("replace");
					response.headers.append("Set-Cookie", browser.cookie());
					return response;
				}
				if (form.get("action") !== "replace") return bare(400);
				if (!validPassword(password)) return render("replace", [{
					field: "password",
					message: labels.passwordHint
				}]);
				if (!await replacePassword(env, passwords, proof, form.get("code"), password)) return render("replace", [{
					field: "code",
					message: labels.codeInvalid
				}]);
				return redirect("/signin?password=saved" + (back ? "&back=" + encodeURIComponent(back) : ""), [clearedSessionCookie(env), browser.cookie(true)]);
			} catch {
				return bare(503);
			}
		}
		if (rest === "/signin/link") {
			if (!googleEnabled(env)) return bare(404);
			if (await resolveIdentity(request, env)) return redirect("/settings");
			try {
				const link = await pendingLink(request, env);
				if (!link || link.provider !== "google") return redirect("/signin?google=expired");
				const render = (sent, invalid = false) => page(context, invalid ? 400 : 200, labels.linkTitle, linkView(link, sent, invalid, context), null, null);
				if (get) return render(url.searchParams.get("sent") === "1");
				const form = await readForm(request);
				if (!form || form.getAll("attempt").length !== 1 || form.get("attempt") !== link.id || form.getAll("action").length !== 1) return bare(400);
				switch (form.get("action")) {
					case "cancel": return withSecurity(await cancelLink(env, link, href("/signin") + "?back=" + encodeURIComponent(link.back)));
					case "send":
						if (await admit(env, "send", link.email, network(request))) await sendLinkCode(env, link, delivery);
						return redirect("/signin/link?sent=1");
					case "confirm": {
						if (form.getAll("code").length !== 1 || !await admit(env, "verify", link.email, network(request))) return render(true, true);
						const result = await confirmLink(env, link, form.get("code"));
						return result ? withSecurity(result) : render(true, true);
					}
					default: return bare(400);
				}
			} catch {
				return redirect("/signin?google=failed");
			}
		}
		if (rest === "/signout") return post ? withSecurity(await signOut(request, env, href("/signin"))) : bare(405);
		if (rest === "/signin/code") {
			if (!post) return bare(405);
			const form = await readForm(request);
			const email = form?.get("email") ?? "";
			const back = backOf(form?.get("back"));
			if (!normalizeEmail(email)) return signInPage(context, 400, url, [{
				message: labels.emailInvalid,
				field: "email"
			}], { email }, env, back);
			try {
				await issueLoginCode(env, email, teamsOptions, delivery);
			} catch {}
			return redirect(`/signin?sent=1${back ? `&back=${encodeURIComponent(back)}` : ""}`);
		}
		if (rest === "/signin/verify") {
			if (!post) return bare(405);
			const form = await readForm(request);
			const back = backOf(form?.get("back"));
			const redeemed = form ? await redeemCode(env, form.get("code")) : null;
			if (!redeemed) return signInPage(context, 400, new URL(href("/signin"), url), [{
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
			return signInPage(context, 200, url, [], {}, env, back);
		}
		if (rest === "/google-failed") {
			const back = backOf(url.searchParams.get("back"));
			return get ? redirect(viewer ? "/settings?google=failed" : `/signin?google=failed${back ? "&back=" + encodeURIComponent(back) : ""}`) : bare(405);
		}
		if (!viewer) return toSignIn(request, rest === "/");
		if (rest === "/") return get ? dashboardPage(context, 200, url, env, viewer) : bare(405);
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
			if (created.reason === "forbidden") return refusalPage(context, 403, viewer);
			const conflict = created.reason === "conflict";
			return dashboardPage(context, conflict ? 409 : 400, url, env, viewer, [{
				message: conflict ? labels.projectConflict : labels.projectInvalid,
				field: conflict ? "project-id" : validProjectId(values.id) ? "project-name" : "project-id"
			}], values);
		}
		if (rest === "/settings") return get ? settingsPage(context, 200, url, env, viewer) : bare(405);
		const requireSignIn = () => page(context, 403, labels.settingsTitle, html`
<div class="zc-teams-head"><h1 class="zc-teams-title">${labels.settingsTitle}</h1></div>
${errorSummary([{ message: labels.settingsSignIn }], labels)}
<a class="zc-button" href="${href("/settings#signout")}">${labels.settingsTitle}</a>`, viewer, "settings");
		if (rest === "/settings/profile") {
			if (!post) return bare(405);
			const form = await readForm(request);
			if (!form) return bare(400);
			if (!await freshSession(env, viewer)) return requireSignIn();
			const name = normalizeName(form.get("name"));
			if (!name) return settingsPage(context, 400, url, env, viewer, [{
				message: labels.profileInvalid,
				field: "display-name"
			}], { name: form.get("name") ?? "" });
			const [updated] = await env.DB.batch([env.DB.prepare(`UPDATE user SET name=?1, updatedAt=datetime('now')
 WHERE id=?2 AND email=?3 AND emailVerified=1 AND ${ACTIVE_USER_SQL("?2")}
 AND EXISTS(SELECT 1 FROM session s WHERE s.id=?4 AND s.userId=?2 AND ${FRESH_SESSION_SQL})`).bind(name, viewer.userId, viewer.email, viewer.sessionId)]);
			return updated.meta?.changes ? redirect("/settings?notice=profile-saved") : requireSignIn();
		}
		if (rest === "/settings/apps/revoke") {
			if (!post) return bare(405);
			const form = await readForm(request);
			const grant = form?.get("grant");
			if (!form || form.size !== 1 || !grant) return bare(400);
			if (!await freshSession(env, viewer)) return requireSignIn();
			if (await revokeConnectedApp(env, viewer, grant)) return redirect("/settings?notice=app-revoked#apps");
			return settingsPage(context, 409, url, env, viewer, [{
				message: labels.stale,
				field: "apps-title"
			}]);
		}
		if (rest === "/settings/google") {
			if (!googleEnabled(env)) return bare(404);
			if (await googleStatus(env, viewer.userId) !== "available") return redirect("/settings");
			const form = post ? await readForm(request) : null;
			if (post && (!form || [...form.keys()].some((key) => form.getAll(key).length !== 1))) return bare(400);
			if (form?.get("action") === "connect") return withSecurity(await googleStart(request, env, {
				connect: true,
				confirmation: form.get("confirmation") ?? ""
			}, googleOptions));
			if (await googleConnectionProof(env, viewer)) return redirect("/settings#google");
			const binding = await hmacSign(env.AUTH_SECRET, "refresh-google", viewer.sessionId);
			const render = (sent = false, invalid = false) => page(context, invalid ? 400 : 200, labels.googleTitle, refreshView(viewer, binding, sent, invalid, context), viewer, "settings");
			if (!form) return render();
			if (!await hmacVerify(env.AUTH_SECRET, "refresh-google", viewer.sessionId, form.get("binding") ?? "")) return bare(403);
			if (form.get("action") === "send") {
				await sendSettingsCode(env, viewer, network(request), delivery);
				return render(true);
			}
			if (form.get("action") !== "verify") return bare(400);
			const cookie = await refreshSettings(env, viewer, network(request), form.get("code"));
			return cookie ? redirect("/settings#google", [cookie]) : render(true, true);
		}
		return await projectRoute(context, request, url, env, viewer, rest) ?? refusalPage(context, 404, viewer);
	}
	async function hostPage(request, env, own) {
		if (!sameOrigin(request, env)) return bare(403);
		if (!await healthy(env)) return bare(503);
		const context = contextFor(request);
		const viewer = await resolveIdentity(request, env);
		if (!viewer) return toSignIn(request);
		const project = await admitted(context, env, viewer, own.projectId, own.minRole);
		if (project instanceof Response) return project;
		const body = html`${projectHeader(project, own.href, context)}\n${await own.body(context, viewer)}`;
		return page(context, own.status ?? 200, `${own.title} · ${project.name}`, body, viewer, "projects");
	}
	const oauthDocument = (context, title, body) => views.document({
		title,
		body: body(context),
		viewer: null,
		nav: null
	}, context).toString();
	return {
		views,
		labels,
		basePath,
		stylesheetHref,
		handle,
		hostPage,
		oauthPages: Object.freeze({
			signInPath: href("/signin"),
			connectionsPath: href("/settings/apps"),
			stylesheet: stylesheetHref,
			renderConsent: (view, request) => oauthDocument(contextFor(request), labels.consentTitle, (context) => views.consent({
				action: view.action,
				clientId: view.client.id,
				project: view.project,
				person: view.person,
				resource: view.resource,
				authoring: view.authoring,
				scopes: view.scopes,
				message: view.message ?? null
			}, context)),
			renderError: (view, request) => oauthDocument(contextFor(request), view.title, (context) => views.oauthMessage({
				title: view.title,
				message: view.message
			}, context)),
			renderConnections: (view, request) => oauthDocument(contextFor(request), labels.connectedAppsTitle, (context) => views.connections({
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
		withReview(request, env, projectId, minimum, action) {
			return withProjectMember(request, env, projectId, minimum, async ({ userId, sessionId, role }) => {
				const proof = (binding) => JSON.stringify([
					sessionId,
					projectId,
					binding
				]);
				return action({
					actor: {
						userId,
						role,
						projectId
					},
					sign: (binding) => hmacSign(env.AUTH_SECRET, "mcp-review", proof(binding)),
					async decision(binding) {
						if (request.method !== "POST" || request.headers.has("authorization")) return null;
						const raw = await readCapped(request, 2048);
						if (typeof raw !== "string") return null;
						const form = new URLSearchParams(raw);
						const decision = form.get("decision");
						if (form.size !== 2 || decision !== "approve" && decision !== "reject" || !await hmacVerify(env.AUTH_SECRET, "mcp-review", proof(binding), form.get("csrf") ?? "")) return null;
						return decision;
					}
				});
			});
		},
		reviewPage(request, env, view) {
			const ja = contextFor(request).locale === "ja";
			if (view.state === "denied") {
				const title = ja ? "確認の権限がありません" : "Review access denied";
				return hostPage(request, env, {
					title,
					status: 403,
					projectId: view.projectId,
					href: view.href,
					minRole: "member",
					body: () => html`<section class="zc-teams-section"><h1 class="zc-teams-title" tabindex="-1" autofocus>${title}</h1>
<p>${ja ? "この操作を確認するには、プロジェクトの管理者にお問い合わせください。" : "Contact the project administrator to request access."}</p></section>`
				});
			}
			const publish = view.kind === "publish";
			const title = publish ? ja ? "公開内容の確認" : "Review publication" : ja ? "下書きの変更を確認" : "Review draft changes";
			const states = {
				ready: "保存可能",
				empty: "変更なし",
				pending: "確認待ち",
				expired: "期限切れ",
				stale: "再確認が必要",
				rejected: "拒否済み",
				approved: "承認済み",
				applying: "適用中",
				succeeded: "完了",
				failed: "失敗",
				unknown: "結果が不明です。再試行する前に処理の受領記録を確認してください。",
				"reconciliation-needed": "CMSにはすでに反映されています。ワークスペースと監査の受領記録を確認してください。"
			};
			const counts = {
				added: "追加",
				changed: "変更",
				removed: "削除",
				skipped: "スキップ",
				blocked: "不可",
				unchanged: "変更なし"
			};
			const en = {
				pending: "Awaiting review",
				stale: "Changes are out of date. Request a new plan.",
				expired: "Review expired. Request a new plan.",
				applying: "Applying changes",
				unknown: "Outcome unknown. Check the receipt before retrying.",
				"reconciliation-needed": "CMS updated. Check the workspace and audit receipt.",
				succeeded: publish ? "Published to the CMS" : "Saved as drafts",
				rejected: "Changes rejected",
				approved: "Approved for one application",
				failed: "Apply failed",
				empty: "No changes"
			};
			const operations = {
				"create-entry": "新規作成",
				"set-fields": "項目の編集",
				"clear-field": "項目のクリア",
				reorder: "並べ替え",
				"link-reference": "参照の設定",
				"link-asset": "素材の設定",
				"restore-revision": "版の復元",
				trash: "ごみ箱へ移動",
				"restore-from-trash": "ごみ箱から復元",
				"unpublish-entry": "公開停止",
				"republish-entry": "再公開",
				supersede: "上書き"
			};
			function renderChange(value) {
				const row = value;
				const ref = row.entry ?? row;
				if (!ref.recordId) return html`<details open><summary>${ja ? "公開の詳細" : "Publication details"}</summary><pre>${JSON.stringify(value, null, 2)}</pre></details>`;
				function side(data, label) {
					if (!data) return html`<div><strong>${label}</strong><p>—</p></div>`;
					const fields = data;
					const values = fields.values && typeof fields.values === "object" ? fields.values : fields;
					return html`<div><strong>${label}</strong>
${typeof fields.lifecycle === "string" && html`<p class="zc-teams-muted">${ja ? fields.lifecycle === "published" ? "公開中" : "下書き" : fields.lifecycle}</p>`}
${Object.entries(values).map(([key, v]) => html`<p class="zc-teams-mono">${key}</p><pre>${typeof v === "string" && v.length ? v : JSON.stringify(v)}</pre>`)}</div>`;
				}
				return html`<article>
<h2 class="zc-teams-section__title">${ref.modelId} / ${ref.recordId}</h2>
<p class="zc-teams-muted">${ja ? counts[row.change ?? ""] ?? row.change : row.change} · ${ja ? operations[row.kind ?? ""] ?? "公開" : row.kind?.replaceAll("-", " ") ?? "Publish"}</p>
<div class="zc-teams-review__sides">${side(row.before, ja ? "変更前" : "Before")}${side(row.after, ja ? "変更後" : "After")}</div>
${row.paths?.length ? html`<p>${ja ? "影響するページ" : "Affected pages"} · ${row.paths.join(", ")}</p>` : null}
</article>`;
			}
			return hostPage(request, env, {
				title,
				projectId: view.projectId,
				href: view.href,
				minRole: publish ? "admin" : "member",
				body: () => html`<section class="zc-teams-section zc-teams-review">
<h1 class="zc-teams-title" tabindex="-1" autofocus>${title}</h1>
<p role="status" class="zc-teams-strong">${ja ? states[view.state] ?? view.state : en[view.state] ?? view.state}</p>
<p>${view.client} · ${view.environment} → ${view.destination}</p>
${view.state === "pending" && html`<p>${publish ? ja ? "他の下書きも含め、保留中のすべての変更をCMSに公開します。" : "This publishes all pending changes to the CMS, including other drafts." : ja ? "以下の変更を下書きに保存します。公開はしません。" : "These changes will be saved as drafts. The published site stays unchanged."}</p>`}
<p>${Object.entries(view.counts).map(([name, count]) => (ja ? counts[name] ?? name : name) + " " + count).join(" · ")}</p>
<details><summary>${ja ? "確認用ダイジェスト" : "Review digest"}</summary><code class="zc-teams-mono">${view.digest}</code></details>
${view.total ? html`<p>${view.offset + 1}–${view.offset + view.rows.length} / ${view.total}</p>` : html`<p>${ja ? "変更なし" : "No changes"}</p>`}
${view.rows.map(renderChange)}
<nav class="zc-teams-actions">
${view.offset > 0 && html`<a class="zc-button" href="${view.href}?offset=${view.offset - 25}">${ja ? "前へ" : "Previous"}</a>`}
${view.offset + view.rows.length < view.total && html`<a class="zc-button" href="${view.href}?offset=${view.offset + 25}">${ja ? "次へ" : "Next"}</a>`}
</nav>
${view.state === "pending" && view.csrf && view.total > 0 && html`<form method="post" action="${view.href}" class="zc-teams-actions">
<input type="hidden" name="csrf" value="${view.csrf}">
<button class="zc-button zc-button--primary" name="decision" value="approve">${publish ? ja ? "全変更の公開を承認" : "Approve publication of all changes" : ja ? "下書きの保存を承認" : "Approve saving drafts"}</button>
<button class="zc-button" name="decision" value="reject">${ja ? "拒否" : "Reject"}</button></form>`}
</section>`
			});
		},
		async fetch(request, env, executionContext) {
			return await handle(request, env, executionContext) ?? refusalPage(contextFor(request), 404, null);
		}
	};
}
export { CONSOLE_CSP, CONSOLE_CSP_GOOGLE, SafeHtml, TeamsConsoleConfigurationError, connectedAppsTable, consoleIcon, consoleLabels, consoleStylesheetResponse, createTeamsConsole, errorSummary, escapeHtml, field, formatTime, html, notice, roleLabel, teamViews, teamsConsoleLabels, teamsConsoleLabelsJa };

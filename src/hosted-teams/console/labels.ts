// Visible text of the teams console. Hosts pick a locale and may override any label; `{name}`-style placeholders are
// replaced with escaped values by the views.

export type TeamsConsoleLocale = "en" | "ja";

export interface TeamsConsoleLabels {
  productName: string; skipToContent: string; mainNavigation: string; projectNavigation: string;
  projects: string; settings: string; signOut: string; members: string; audit: string; back: string; openEditor: string;
  errorSummaryTitle: string;
  // Sign-in
  signInTitle: string; requestTitle: string; newCodeTitle: string; signInIntro: string; email: string; emailHint: string; sendCode: string;
  codeTitle: string; codeIntro: string; code: string; codeHint: string; verifyCode: string;
  codeSent: string; codeInvalid: string; emailInvalid: string; or: string; signInWithGoogle: string; googleFailed: string;
  googleSetupHint: string; googleConnectFailed: string; linkTitle: string; linkIntro: string; linkSent: string;
  linkConfirm: string; linkCancel: string; linkInvalid: string; linkExpired: string;
  password: string; passwordSignIn: string; passwordFailed: string; passwordSetup: string; passwordHint: string;
  passwordIntro: string; passwordSent: string; newPassword: string; passwordSaved: string; sendProof: string;
  cancel: string; refreshIntro: string; refreshCode: string; refreshVerify: string;
  // Dashboard
  dashboardTitle: string; dashboardIntro: string; noProjects: string; projectName: string; projectId: string; projectIdHint: string;
  role: string; actions: string; createProjectTitle: string; createProject: string; projectInvalid: string; projectConflict: string;
  projectCreated: string; joined: string; signedIn: string;
  // Roles
  roleAdmin: string; roleMember: string; roleRevoked: string;
  // Settings
  settingsTitle: string; settingsSignIn: string; profileTitle: string; displayName: string; displayNameHint: string; saveProfile: string; profileInvalid: string; profileSaved: string;
  googleTitle: string; googleConnected: string; googleAvailable: string; connectGoogle: string; googleConnectedNotice: string;
  connectedAppsTitle: string; connectedAppsEmpty: string; appName: string; appProject: string; appScopes: string; appLastUsed: string; appExpires: string; revokeApp: string; never: string; appRevoked: string;
  scopeNames: Readonly<Record<string, string>>; scopeDescriptions: Readonly<Record<string, string>>;
  // OAuth consent
  consentDestination?: string; consentTitle: string; consentIntro: string; consentResource: string; consentChoose: string; consentNothingSelected: string; consentAllow: string; consentDeny: string;
  signOutTitle: string; signOutIntro: string;
  // Members
  membersTitle: string; membersIntro: string; name: string; google: string; yes: string; no: string; you: string;
  changeRole: string; roleFor: string; revoke: string; inviteTitle: string; inviteIntro: string; invite: string;
  invitationsTitle: string; noInvitations: string; status: string; issuedBy: string; expires: string; delivery: string;
  statusPending: string; statusAccepted: string; statusCancelled: string; statusExpired: string;
  handoffAccepted: string; handoffRejected: string; handoffUnconfirmed: string;
  resend: string; cancelInvitation: string; invitationFor: string;
  invited: string; resent: string; cancelled: string; roleChanged: string; revoked: string;
  inviteInvalid: string; inviteConflict: string; tooSoon: string; stale: string; lastAdmin: string; deliveryRejected: string; deliveryUnconfirmed: string;
  revokeTitle: string; revokeIntro: string; confirmRevoke: string; keepAccess: string;
  // Audit
  auditTitle: string; auditIntro: string; noAudit: string; when: string; actor: string; subject: string; event: string; older: string; newest: string;
  events: Readonly<Record<string, string>>;
  // Refusals
  forbiddenTitle: string; forbiddenIntro: string; notFoundTitle: string; notFoundIntro: string;
}

export const teamsConsoleLabels: TeamsConsoleLabels = {
  productName: "zudo-composer", skipToContent: "Skip to content", mainNavigation: "Main", projectNavigation: "Project",
  projects: "Projects", settings: "Settings", signOut: "Sign out", members: "Members", audit: "Audit log", back: "Back to projects", openEditor: "Open editor",
  errorSummaryTitle: "There is a problem",
  signInTitle: "Sign in", requestTitle: "Get a sign-in code", newCodeTitle: "Need a new code?", signInIntro: "Enter your email address. If it belongs to a member, we send a one-time sign-in code.",
  email: "Email address", emailHint: "The address your invitation was sent to.", sendCode: "Send sign-in code",
  codeTitle: "Enter your code", codeIntro: "Paste the code from your sign-in or invitation email. Codes work once and expire after 15 minutes.",
  code: "Code", codeHint: "32 letters and digits.", verifyCode: "Sign in with code",
  codeSent: "If that address can sign in, a code is on its way. Check your inbox, then enter the code below.",
  codeInvalid: "That code is invalid or expired. Request a new code.", emailInvalid: "Enter a valid email address.",
  or: "or", signInWithGoogle: "Sign in with Google", googleFailed: "Google sign-in did not complete. Choose an account with a verified email address or use a sign-in code.",
  googleSetupHint: "To connect Google, sign in with a method you already use or confirm a code after choosing Google. You can cancel and keep your current sign-in.",
  password: "Password", passwordSignIn: "Sign in with a password", passwordFailed: "The email address or password is incorrect.",
  passwordSetup: "Set or reset a password", passwordHint: "Use 15 to 128 characters. Spaces count.",
  passwordIntro: "First confirm your email with a new code. Saving your password signs you out on all devices.",
  passwordSent: "If this address is eligible, enter the new password code here within 15 minutes.",
  newPassword: "New password", passwordSaved: "Password saved. Sign in again.", sendProof: "Send confirmation code",
  cancel: "Cancel", refreshIntro: "Confirm your email again before connecting Google. Enter a new code here within five minutes.",
  refreshCode: "Send a new code", refreshVerify: "Confirm email",
  googleConnectFailed: "Google was not connected. Choose a Google account with the same verified email address that you use here. A connection to another account cannot be replaced.",
  linkTitle: "Connect Google to your existing account?",
  linkIntro: "You chose {email} on Google. If you use this address here, request a code and confirm to use Google for future sign-ins. This won’t create an account or replace an existing connection.",
  linkSent: "If this address can be connected, look for a new code in your email. Use it here within 10 minutes of choosing Google. No email? Wait a minute before requesting another code, or cancel and sign in by email.",
  linkConfirm: "Connect Google and sign in", linkCancel: "Cancel and return to sign-in",
  linkInvalid: "Couldn’t connect Google. Use the latest code for this request. If it expired or another account is already connected, cancel and sign in by email.",
  linkExpired: "This connection request expired or is no longer available. Sign in again to start over.",
  dashboardTitle: "Projects", dashboardIntro: "Projects you belong to and your role in each.", noProjects: "You do not belong to any project yet.",
  projectName: "Project name", projectId: "Project id", projectIdHint: "Lowercase letters, digits and hyphens, up to 63 characters. It cannot change later.",
  role: "Role", actions: "Actions", createProjectTitle: "Create a project", createProject: "Create project",
  projectInvalid: "Enter a project id of lowercase letters, digits and hyphens, and a name of 1–80 characters.",
  projectConflict: "A project with that id already exists.", projectCreated: "Project created. You are its admin.",
  joined: "You joined the project.", signedIn: "You are signed in.",
  roleAdmin: "Admin", roleMember: "Member", roleRevoked: "Revoked",
  settingsTitle: "Settings", settingsSignIn: "To edit your profile or disconnect an app, sign out and sign in again.",
  profileTitle: "Profile", displayName: "Display name", displayNameHint: "1–80 characters. Other members see this name.",
  saveProfile: "Save profile", profileInvalid: "Enter a display name of 1–80 characters.", profileSaved: "Profile saved.",
  googleTitle: "Google sign-in", googleConnected: "Your Google account is connected. You can sign in with Google.",
  googleAvailable: "Choose a Google account with the verified address {email}. You can cancel and keep your current sign-in.",
  connectGoogle: "Connect Google", googleConnectedNotice: "Google connected.",
  connectedAppsTitle: "Connected apps", connectedAppsEmpty: "No apps are connected.", appName: "App", appProject: "Project", appScopes: "Access",
  appLastUsed: "Last used", appExpires: "Expires", revokeApp: "Disconnect", never: "Never", appRevoked: "App disconnected. Its tokens no longer work.",
  consentDestination: "Environment {environment} · Return to {host}",
  scopeNames: { "mcp:read": "Read workspace",
    "mcp:propose": "Propose edits",
    "mcp:edit": "Save drafts",
    "mcp:bulk": "Bulk changes",
    "mcp:lifecycle": "Entry status",
    "mcp:assets": "Assets",
    "mcp:publish": "Publish workspace",
    "mcp:audit": "Operation history", read: "Read", propose: "Propose", publish: "Publish" },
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
    publish: "Publish changes a member has reviewed",
  },
  consentTitle: "Connect an app",
  consentIntro: "{client} asks to act as {name} ({email}) in the project {project} for up to 30 days. It renews its access on its own until then. You can disconnect it at any time under Settings, Connected apps.",
  consentResource: "Resource", consentChoose: "Choose what to allow", consentNothingSelected: "Select at least one listed permission, or choose Deny.",
  consentAllow: "Allow selected", consentDeny: "Deny",
  signOutTitle: "Sign out", signOutIntro: "End this session on this browser.",
  membersTitle: "Members", membersIntro: "Everyone with access to this project. Revoking ends their access at once.",
  name: "Name", google: "Google", yes: "Connected", no: "Not connected", you: "(you)",
  changeRole: "Change role", roleFor: "Role for {name}", revoke: "Revoke", inviteTitle: "Invite a member",
  inviteIntro: "New people join as members. The invitation code expires after 15 minutes.", invite: "Send invitation",
  invitationsTitle: "Invitations", noInvitations: "No invitations in the past 30 days.", status: "Status", issuedBy: "Issued by", expires: "Expires", delivery: "Delivery",
  statusPending: "Pending", statusAccepted: "Accepted", statusCancelled: "Cancelled", statusExpired: "Expired",
  handoffAccepted: "Handed to mail", handoffRejected: "Rejected", handoffUnconfirmed: "Unconfirmed",
  resend: "Resend", cancelInvitation: "Cancel", invitationFor: "invitation for {email}",
  invited: "Invitation sent.", resent: "Invitation resent.", cancelled: "Invitation cancelled.", roleChanged: "Role changed.", revoked: "Access revoked.",
  inviteInvalid: "Enter a valid email address of up to 254 characters.", inviteConflict: "That person is already an active member.",
  tooSoon: "An invitation was issued less than a minute ago. Wait a minute, then use Resend.",
  stale: "This changed in the meantime. Review the current list and try again.",
  lastAdmin: "A project needs at least one admin. Promote another member first.",
  deliveryRejected: "The mail service rejected the message before sending. Wait a minute before resending.",
  deliveryUnconfirmed: "Delivery could not be confirmed. The code may still arrive. Wait a minute before resending.",
  revokeTitle: "Revoke access", revokeIntro: "{name} ({email}) loses access to {project} immediately, and their connected apps for this project are disconnected. They can return only through a new invitation.",
  confirmRevoke: "Revoke access", keepAccess: "Keep access",
  auditTitle: "Audit log", auditIntro: "Team changes for this project, newest first.", noAudit: "No entries yet.",
  when: "When", actor: "Actor", subject: "Subject", event: "Event", older: "Older entries", newest: "Newest entries",
  events: {
    "project-created": "Project created", "installation-bootstrap": "Installation enrolled", "invitation-issued": "Invitation issued", "invitation-resent": "Invitation resent",
    "invitation-cancelled": "Invitation cancelled", "invitation-accepted": "Invitation accepted", "role-admin": "Role set to admin",
    "role-member": "Role set to member", "role-revoked": "Access revoked", "app-grants-revoked": "Connected apps disconnected",
    "client-grant": "App connected", "token-revoked": "App disconnected", "code-reuse-revoked": "App disconnected: code reused",
    "refresh-reuse-revoked": "App disconnected: refresh token reused", "read-credential-issued": "Read credential issued", "read-credential-revoked": "Read credential revoked",
    "content-published": "Content published",
  },
  forbiddenTitle: "Admins only", forbiddenIntro: "Only an admin of this project can open this page.",
  notFoundTitle: "Not found", notFoundIntro: "This page does not exist, or you do not have access to it.",
};

export const teamsConsoleLabelsJa: TeamsConsoleLabels = {
  productName: "zudo-composer", skipToContent: "本文へ移動", mainNavigation: "メイン", projectNavigation: "プロジェクト",
  projects: "プロジェクト", settings: "設定", signOut: "サインアウト", members: "メンバー", audit: "監査ログ", back: "プロジェクト一覧へ戻る", openEditor: "エディターを開く",
  errorSummaryTitle: "入力内容を確認してください",
  signInTitle: "サインイン", requestTitle: "サインインコードを受け取る", newCodeTitle: "新しいコードが必要なとき", signInIntro: "メールアドレスを入力してください。メンバーのアドレスであれば、1回限りのサインインコードを送信します。",
  email: "メールアドレス", emailHint: "招待メールを受け取ったアドレスです。", sendCode: "サインインコードを送信",
  codeTitle: "コードを入力", codeIntro: "サインインまたは招待のメールに記載されたコードを貼り付けてください。コードは1回限り有効で、15分で失効します。",
  code: "コード", codeHint: "英数字32文字です。", verifyCode: "コードでサインイン",
  codeSent: "サインインできるアドレスであれば、コードを送信しました。受信箱を確認し、下にコードを入力してください。",
  codeInvalid: "コードが無効か、有効期限が切れています。新しいコードを請求してください。", emailInvalid: "有効なメールアドレスを入力してください。",
  or: "または", signInWithGoogle: "Googleでサインイン", googleFailed: "Googleでのサインインを完了できませんでした。確認済みのメールアドレスがあるアカウントを選ぶか、コードでサインインしてください。",
  googleSetupHint: "Googleを接続するには、いつもの方法でサインインするか、Googleを選んだ後にメールのコードで確認してください。キャンセルしても今までの方法を使えます。",
  password: "パスワード", passwordSignIn: "パスワードでサインイン", passwordFailed: "メールアドレスまたはパスワードが正しくありません。",
  passwordSetup: "パスワードを設定・再設定", passwordHint: "空白を含めて15〜128文字で入力してください。",
  passwordIntro: "新しいコードでメールアドレスを確認します。保存すると、すべての端末でサインアウトします。",
  passwordSent: "設定できる場合は確認コードが届きます。15分以内にこの画面で入力してください。",
  newPassword: "新しいパスワード", passwordSaved: "パスワードを保存しました。もう一度サインインしてください。", sendProof: "確認コードを送信",
  cancel: "キャンセル", refreshIntro: "Googleを接続する前に、メールアドレスを再確認します。新しいコードを5分以内にこの画面で入力してください。",
  refreshCode: "新しいコードを送信", refreshVerify: "メールアドレスを確認",
  googleConnectFailed: "Googleを接続できませんでした。登録済みのメールアドレスと同じ、確認済みのGoogleアカウントを選んでください。別のアカウントとの接続は上書きできません。",
  linkTitle: "登録済みのアカウントにGoogleを接続しますか？",
  linkIntro: "Googleで選んだアドレスは {email} です。登録済みのアドレスと同じ場合は、コードを受け取り、この画面で接続を確定してください。次回からGoogleでサインインできます。新規登録や接続の上書きは行いません。",
  linkSent: "接続できる場合は、メールでコードが届きます。Googleを選んでから10分以内にこの画面で入力してください。届かない場合は1分待ってから再送するか、キャンセルしてメールでサインインしてください。",
  linkConfirm: "Googleを接続してサインイン", linkCancel: "キャンセルしてサインインに戻る",
  linkInvalid: "接続できませんでした。今回届いた最新のコードを入力してください。期限切れの場合や別のアカウントに接続済みの場合は、キャンセルしてメールでサインインしてください。",
  linkExpired: "接続の手続きが期限切れか、すでに終了しています。もう一度サインインしてください。",
  dashboardTitle: "プロジェクト", dashboardIntro: "参加しているプロジェクトと、それぞれのロールです。", noProjects: "まだどのプロジェクトにも参加していません。",
  projectName: "プロジェクト名", projectId: "プロジェクトID", projectIdHint: "英小文字・数字・ハイフンで63文字まで。後から変更できません。",
  role: "ロール", actions: "操作", createProjectTitle: "プロジェクトを作成", createProject: "プロジェクトを作成",
  projectInvalid: "英小文字・数字・ハイフンのプロジェクトIDと、1〜80文字の名前を入力してください。",
  projectConflict: "そのIDのプロジェクトはすでに存在します。", projectCreated: "プロジェクトを作成しました。あなたが管理者です。",
  joined: "プロジェクトに参加しました。", signedIn: "サインインしました。",
  roleAdmin: "管理者", roleMember: "メンバー", roleRevoked: "取り消し済み",
  settingsTitle: "設定", settingsSignIn: "プロフィールを編集したりアプリの接続を解除したりするには、サインアウトしてからもう一度サインインしてください。",
  profileTitle: "プロフィール", displayName: "表示名", displayNameHint: "1〜80文字。ほかのメンバーに表示されます。",
  saveProfile: "プロフィールを保存", profileInvalid: "1〜80文字の表示名を入力してください。", profileSaved: "プロフィールを保存しました。",
  googleTitle: "Googleでのサインイン", googleConnected: "Googleアカウントが接続されています。Googleでサインインできます。",
  googleAvailable: "確認済みのアドレスが {email} と一致するGoogleアカウントを選んでください。キャンセルしても今までの方法を使えます。",
  connectGoogle: "Googleを接続", googleConnectedNotice: "Googleを接続しました。",
  connectedAppsTitle: "接続済みアプリ", connectedAppsEmpty: "接続済みのアプリはありません。", appName: "アプリ", appProject: "プロジェクト", appScopes: "アクセス",
  appLastUsed: "最終使用", appExpires: "有効期限", revokeApp: "接続を解除", never: "なし", appRevoked: "アプリの接続を解除しました。そのトークンはもう使えません。",
  consentDestination: "環境 {environment} ・ 戻り先 {host}",
  scopeNames: { "mcp:read": "ワークスペースの閲覧",
    "mcp:propose": "編集の提案",
    "mcp:edit": "下書きの保存",
    "mcp:bulk": "一括変更",
    "mcp:lifecycle": "公開状態の変更",
    "mcp:assets": "素材",
    "mcp:publish": "ワークスペースの公開",
    "mcp:audit": "操作履歴", read: "読み取り", propose: "提案", publish: "公開" },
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
    publish: "メンバーが確認した変更を公開します",
  },
  consentTitle: "アプリの接続",
  consentIntro: "{client} が、プロジェクト {project} で {name}（{email}）として最長30日間操作することを求めています。その間、アクセスは自動で更新されます。接続はいつでも「設定」の「接続済みアプリ」から解除できます。",
  consentResource: "リソース", consentChoose: "許可する内容を選んでください", consentNothingSelected: "一覧から1つ以上選ぶか、「拒否」を選んでください。",
  consentAllow: "選択した内容を許可", consentDeny: "拒否",
  signOutTitle: "サインアウト", signOutIntro: "このブラウザーのセッションを終了します。",
  membersTitle: "メンバー", membersIntro: "このプロジェクトにアクセスできる人です。取り消すと直ちにアクセスできなくなります。",
  name: "名前", google: "Google", yes: "接続済み", no: "未接続", you: "(あなた)",
  changeRole: "ロールを変更", roleFor: "{name}のロール", revoke: "取り消す", inviteTitle: "メンバーを招待",
  inviteIntro: "新しい人はメンバーとして参加します。招待コードは15分で失効します。", invite: "招待を送信",
  invitationsTitle: "招待", noInvitations: "過去30日間の招待はありません。", status: "状態", issuedBy: "発行者", expires: "有効期限", delivery: "配信",
  statusPending: "保留中", statusAccepted: "承諾済み", statusCancelled: "キャンセル済み", statusExpired: "期限切れ",
  handoffAccepted: "メールに引き渡し済み", handoffRejected: "拒否", handoffUnconfirmed: "未確認",
  resend: "再送信", cancelInvitation: "キャンセル", invitationFor: "{email}への招待",
  invited: "招待を送信しました。", resent: "招待を再送信しました。", cancelled: "招待をキャンセルしました。", roleChanged: "ロールを変更しました。", revoked: "アクセスを取り消しました。",
  inviteInvalid: "254文字以内の有効なメールアドレスを入力してください。", inviteConflict: "その人はすでに有効なメンバーです。",
  tooSoon: "1分以内に招待が発行されています。1分待ってから再送信してください。",
  stale: "その間に内容が変わりました。現在の一覧を確認してから、もう一度お試しください。",
  lastAdmin: "プロジェクトには管理者が1人以上必要です。先にほかのメンバーを管理者にしてください。",
  deliveryRejected: "メールサービスが送信前にメッセージを拒否しました。1分待ってから再送信してください。",
  deliveryUnconfirmed: "配信を確認できませんでした。コードが届く可能性があります。1分待ってから再送信してください。",
  revokeTitle: "アクセスを取り消す", revokeIntro: "{name}({email})は直ちに{project}にアクセスできなくなり、このプロジェクトの接続済みアプリも解除されます。戻るには新しい招待が必要です。",
  confirmRevoke: "アクセスを取り消す", keepAccess: "取り消さない",
  auditTitle: "監査ログ", auditIntro: "このプロジェクトのチームの変更です。新しい順に表示します。", noAudit: "まだ記録はありません。",
  when: "日時", actor: "実行者", subject: "対象", event: "イベント", older: "古い記録", newest: "最新の記録",
  events: {
    "project-created": "プロジェクト作成", "installation-bootstrap": "インストールの登録", "invitation-issued": "招待の発行", "invitation-resent": "招待の再送信",
    "invitation-cancelled": "招待のキャンセル", "invitation-accepted": "招待の承諾", "role-admin": "管理者に変更",
    "role-member": "メンバーに変更", "role-revoked": "アクセスの取り消し", "app-grants-revoked": "接続済みアプリの解除",
    "client-grant": "アプリの接続", "token-revoked": "アプリの接続解除", "code-reuse-revoked": "アプリの接続解除（コードの再使用）",
    "refresh-reuse-revoked": "アプリの接続解除（リフレッシュトークンの再使用）", "read-credential-issued": "読み取り用認証情報の発行", "read-credential-revoked": "読み取り用認証情報の取り消し",
    "content-published": "コンテンツの公開",
  },
  forbiddenTitle: "管理者専用", forbiddenIntro: "このページを開けるのは、このプロジェクトの管理者だけです。",
  notFoundTitle: "見つかりません", notFoundIntro: "このページは存在しないか、アクセスする権限がありません。",
};

export function consoleLabels(locale: TeamsConsoleLocale = "en", overrides: Partial<TeamsConsoleLabels> = {}): TeamsConsoleLabels {
  const base = locale === "ja" ? teamsConsoleLabelsJa : teamsConsoleLabels;
  return { ...base, ...overrides, events: { ...base.events, ...overrides.events } };
}

/** Replace `{key}` placeholders. Values are plain strings; the views escape the result. */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? values[key] : match);
}

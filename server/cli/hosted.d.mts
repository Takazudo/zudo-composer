export const HOSTED_USAGE: string;
export class HostedCliError extends Error {
  constructor(message: string, exitCode?: number);
  exitCode: number;
}
export function validOrigin(value: unknown): string | null;
export function parseHostedArguments(argv: string[]):
  | { help: true }
  | { error: string }
  | { verb: "login" | "logout" | "plan" | "publish"; options: Record<string, string | boolean> };
export function credentialPath(env: Record<string, string | undefined>, platform: string, home?: string): string;
export function assertOutsideWorkTree(directory: string): Promise<void>;
export interface StoredCredential {
  client: string; project: string | null; scope: string; resource: string; issuer: string; tokenEndpoint: string; revocationEndpoint: string | null;
  accessToken: string; accessExpires: number; refreshToken: string; updated: string;
}
export interface CredentialFile { version: 1; credentials: Record<string, StoredCredential> }
export function readCredentialFile(path: string, platform: string, owner?: { uid?: number | undefined }): Promise<CredentialFile>;
export function writeCredentialFile(path: string, data: CredentialFile): Promise<void>;
export function withCredentialLock<T>(path: string, work: () => Promise<T>, timing?: { waitMs?: number; staleMs?: number }): Promise<T>;
export function startLoopbackReceiver(options: { state: string; issuer: string; timeoutMs: number }): Promise<{ redirectUri: string; result: Promise<{ code: string }>; cancel(): void }>;
export function findBrowserOpener(platform: string, env: Record<string, string | undefined>): Promise<{ command: string; args: string[] } | null>;
export interface HostedProcess {
  stdout: { write(value: string): unknown };
  stderr: { write(value: string): unknown };
  exitCode?: number | undefined;
  platform: string;
  env: Record<string, string | undefined>;
}
export interface HostedDeps {
  proc?: HostedProcess;
  fetch?: typeof fetch;
  openBrowser?: (url: string) => void | Promise<void>;
  now?: () => number;
  credentialFile?: string;
}
export function runHostedCli(argv: string[], deps?: HostedDeps): Promise<void>;

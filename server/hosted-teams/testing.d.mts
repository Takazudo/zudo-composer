/** A private service binding (Cloudflare `Fetcher`). */
interface TeamsServiceBinding {
    fetch(request: Request): Promise<Response>;
}

interface MemoryMailMessage {
    email: string;
    code: string;
    origin: string;
    purpose?: "google-link";
}
type MemoryMailMode = "accept" | "reject" | "unconfirmed" | "throw";
interface MemoryMailSink {
    /** Pass as the MAIL binding (or wrap `binding.fetch` as a Miniflare service binding). */
    binding: TeamsServiceBinding;
    /** Every request the binding received, in order. Holds codes: test evidence only. */
    readonly messages: MemoryMailMessage[];
    /** How the next deliveries answer: 2xx, a confirmed rejection, a 5xx without the header, or a thrown error. */
    respondWith(mode: MemoryMailMode): void;
    latestCode(email: string): string | undefined;
}
declare function createMemoryMailSink(): MemoryMailSink;
interface SimulatedGoogleAccount {
    sub: string;
    email: string;
    emailVerified?: boolean;
}
interface SimulatedGoogle {
    /** True for Google's token and key endpoints. */
    handles(request: Request): boolean;
    /** Serves the token endpoint (PKCE, client secret, redirect and single use checked) and the published keys. */
    fetch(request: Request): Promise<Response>;
    /** The person chooses `account` on Google's consent screen: the callback URL Google would redirect to. */
    consent(authorizationUrl: string, account: SimulatedGoogleAccount): string;
    /** The person cancels the prompt. */
    cancel(authorizationUrl: string): string;
    /** Every request seen by `fetch`, without bodies. */
    readonly requests: {
        method: string;
        url: string;
    }[];
}
declare function createSimulatedGoogle(options: {
    clientId: string;
    clientSecret: string;
}): Promise<SimulatedGoogle>;
interface OutboundRoute {
    handles(request: Request): boolean;
    fetch(request: Request): Promise<Response>;
}
interface RecordingOutbound {
    /** Use as the Worker's outbound fetch (for example Miniflare's `outboundService`) or as `options.fetch`. */
    fetch(request: Request): Promise<Response>;
    /** Requests no route handled; each was answered 403 without leaving the process. */
    readonly blocked: {
        method: string;
        url: string;
    }[];
}
declare function createRecordingOutbound(routes: readonly OutboundRoute[]): RecordingOutbound;

export { createMemoryMailSink, createRecordingOutbound, createSimulatedGoogle };
export type { MemoryMailMessage, MemoryMailMode, MemoryMailSink, OutboundRoute, RecordingOutbound, SimulatedGoogle, SimulatedGoogleAccount };

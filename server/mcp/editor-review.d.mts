import type { IncomingMessage, ServerResponse } from "node:http";

export type ResolveEditor = (request: IncomingMessage, draftId: string) => Promise<{
  inspect(id: string): Promise<{ title: string; generation: number; stale: boolean; state: string; changes: unknown[]; images: unknown[] }>;
  decide(id: string, generation: number, decision: "accept" | "reject"): Promise<unknown>;
} | null>;
export function editorReview(resolveEditor: ResolveEditor): (req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void>;

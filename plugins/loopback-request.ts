import { isIP } from "node:net";
import type { IncomingMessage } from "node:http";

function loopback(peer: string | undefined): boolean {
  if (!peer) return false;
  if (isIP(peer) === 6) { const host = new URL(`http://[${peer}]`).hostname; if (host === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)) return true; }
  if (peer.startsWith("::ffff:")) peer = peer.slice(7);
  return isIP(peer) === 4 && peer.split(".")[0] === "127";
}
/** Direct socket and literal loopback authority only; proxy headers are never authority. */
export function trustedLoopbackRequest(req: Pick<IncomingMessage, "headers" | "socket">, https: boolean): boolean {
  if (!loopback(req.socket.remoteAddress) || Object.keys(req.headers).some((key) => key === "forwarded" || key.startsWith("x-forwarded-"))) return false;
  const host = req.headers.host, origin = req.headers.origin;
  if (typeof host !== "string" || typeof origin !== "string" || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::[1-9][0-9]{0,4})?$/.test(host)) return false;
  try { const url = new URL(`${https ? "https" : "http"}://${host}`); return url.host === host && origin === url.origin && Number(url.port || (https ? 443 : 80)) === req.socket.localPort; } catch { return false; }
}

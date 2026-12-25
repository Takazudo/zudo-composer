/** An address as people read it: `/authors/søn`, not `/authors/s%C3%B8n`. */
export function readablePath(pathname: string): string {
  try { return decodeURI(pathname); } catch { return pathname; }
}

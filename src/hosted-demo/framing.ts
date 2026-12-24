/**
 * Whether this document is the editor's own same-origin preview frame. The
 * editor chrome around such a frame already carries the public-demo notice,
 * so the framed preview leaves it out; a preview opened in its own tab, or
 * framed by another origin, still shows it.
 */
export function framedBySameOriginEditor(view: Window = window): boolean {
  if (view.parent === view) return false;
  try { return view.parent.location.origin === view.location.origin; }
  catch { return false; }
}

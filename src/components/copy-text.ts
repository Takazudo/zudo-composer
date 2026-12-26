/** Copies text and says whether that worked; `what` names it in the message. */
export async function copyText(text: string, what: string, notify: (message: string) => void): Promise<void> {
  try { await navigator.clipboard.writeText(text); }
  catch { notify("The browser did not allow copying."); return; }
  notify(`${what} copied`);
}

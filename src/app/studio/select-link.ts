/**
 * The click handler of a link that selects something in place. A click with a
 * modifier key or another button keeps the browser's own meaning, such as
 * opening a new tab.
 */
export function selects(select: () => void): (event: MouseEvent) => void {
  return (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    select();
  };
}

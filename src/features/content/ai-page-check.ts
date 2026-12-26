// What keeps a drawn page from counting as shown: a part that failed, or an
// image or a font that does not load.

const WAIT_MS = 10_000;

/** What a lazy image below the visible part loads once it is scrolled to, without touching the page. */
function eagerCopy(image: HTMLImageElement): HTMLImageElement {
  const copy = (image.closest("picture") ?? image).cloneNode(true) as Element;
  const own = copy.localName === "img" ? copy as HTMLImageElement : copy.querySelector("img")!;
  own.loading = "eager";
  return own;
}

const inTime = (work: Promise<unknown>): Promise<unknown> => Promise.race([work, new Promise((_, refuse) => { setTimeout(refuse, WAIT_MS); })]);

/** Looks at a page that was just drawn in a frame of this origin. Null when a visitor would see all of it. */
export async function pageProblem(page: Document): Promise<string | null> {
  const view = page.defaultView!;
  // The second frame follows what the page itself changes after it was filled.
  await new Promise((done) => { view.requestAnimationFrame(() => view.requestAnimationFrame(done)); });
  if (page.querySelector(".site-delivery__component-error")) return "A part of the page could not be displayed.";
  const images = await Promise.allSettled([...page.images].map((image) => inTime((image.loading === "lazy" && !image.complete ? eagerCopy(image) : image).decode())));
  if (images.some(({ status }) => status === "rejected")) return "An image on the page does not load.";
  await inTime(page.fonts.ready).catch(() => null);
  return [...page.fonts].some(({ status }) => status === "error") ? "A font of the page does not load." : null;
}

/**
 * The key belongs to an input method: Escape takes a Japanese conversion back,
 * Enter accepts it. Safari sends the key that ends a conversion after the
 * composition is over, and only its code 229 gives it away.
 */
export const composing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

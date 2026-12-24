// A minimal escaping template for server-rendered console pages. Every interpolated value is escaped unless it is
// itself a SafeHtml produced by `html`; arrays are joined. There is deliberately no public raw-string escape hatch.

const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };

/** Escape text for an HTML text node or a double- or single-quoted attribute value. */
export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"'`]/g, character => ESCAPES[character]);
}

const TRUSTED = Symbol("zudo-composer.safe-html");

/** Markup built by `html`. Only `html` can create one, so a SafeHtml never holds unescaped input. */
export class SafeHtml {
  readonly [TRUSTED] = true;
  readonly #value: string;
  private constructor(value: string) { this.#value = value; }
  toString(): string { return this.#value; }
  /** @internal */
  static fromTemplate(value: string): SafeHtml { return new SafeHtml(value); }
}

/** A value an `html` template accepts: text (escaped), markup, nothing, or a list of those. */
export type HtmlValue = SafeHtml | string | number | boolean | null | undefined | readonly HtmlValue[];

function render(value: HtmlValue): string {
  if (value === null || value === undefined || value === false || value === true) return "";
  if (Array.isArray(value)) return (value as readonly HtmlValue[]).map(render).join("");
  if (value instanceof SafeHtml) return value.toString();
  return escapeHtml(value);
}

/**
 * Tagged template: `html\`<p class="x">${name}</p>\``. Interpolations are escaped; `null`, `undefined` and booleans
 * render nothing, so `${condition && html\`…\`}` is safe. Never interpolate into a tag or attribute name, an unquoted
 * attribute, a URL attribute without checking the scheme, or a `<script>`/`<style>` body.
 */
export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {
  let out = strings[0];
  for (let index = 0; index < values.length; index += 1) out += render(values[index]) + strings[index + 1];
  return SafeHtml.fromTemplate(out);
}

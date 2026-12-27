// The committed site-project.json compiled through the public static build
// API: validation, an exact Assets lock, and release policy.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { CompositionNode } from "zudo-composer/site-project";
import { compileStaticSite, type StaticSiteCompilation } from "zudo-composer/site-build";
import { componentPack } from "../components/pack";

type SiteCompiledRoute = StaticSiteCompilation["build"]["routes"][number];

const packageRoot = resolve(import.meta.dirname, "..");

const PRODUCT_SLUGS = [
  "brass-rule",
  "candle-set",
  "card-wallet",
  "clip-light",
  "field-pen",
  "key-loop",
  "ledger-notebook",
  "pocket-torch",
  "rain-cape",
  "slate-tray",
  "sling-pouch",
  "wick-lamp",
];

const EXPECTED_H1: Record<string, string> = {
  "/": "Objects for *quiet* work",
  "/products": "All products",
  "/desk": "Desk",
  "/carry": "Carry",
  "/light": "Light",
  "/cart": "Your cart",
  "/checkout": "Checkout",
  "/about": "About Nightjar Supply",
  "/faq": "Questions",
  "/products/ledger-notebook": "Ledger Notebook A5",
  "/products/brass-rule": "Brass Rule 30 cm",
  "/products/field-pen": "Field Pen",
  "/products/slate-tray": "Slate Desk Tray",
  "/products/sling-pouch": "Sling Pouch",
  "/products/card-wallet": "Card Wallet",
  "/products/key-loop": "Key Loop",
  "/products/rain-cape": "Packable Rain Cape",
  "/products/wick-lamp": "Wick Lamp",
  "/products/pocket-torch": "Pocket Torch",
  "/products/candle-set": "Candle Set",
  "/products/clip-light": "Clip Reading Light",
};

let compiled: StaticSiteCompilation;

const within = (list: readonly CompositionNode[]): CompositionNode[] => list.flatMap((item) => [item, ...Object.values(item.slots).flatMap(within)]);
const nodes = (route: SiteCompiledRoute) => within(route.composition.document.root);

/** The components that render an `<h1>`: a hero, or a section heading set to h1. */
function headings(route: SiteCompiledRoute): string[] {
  return nodes(route)
    .filter((item) => item.componentId === "shop.hero" || (item.componentId === "shop.section-heading" && item.props.as === "h1"))
    .map((item) => String(item.props.heading));
}

const route = (pathname: string) => {
  const found = compiled.build.routes.find((candidate) => candidate.pathname === pathname);
  if (!found) throw new Error(`No compiled route ${pathname}`);
  return found;
};

beforeAll(async () => {
  compiled = await compileStaticSite({ projectPath: resolve(packageRoot, "site-project.json"), pack: componentPack, assetsStoreRoot: resolve(packageRoot, "cms/assets") });
});

describe("demo-webshop compiled site", () => {
  it("compiles every expected route, each with exactly one h1", () => {
    expect(compiled.build.routes.map(({ pathname }) => pathname).sort()).toEqual(Object.keys(EXPECTED_H1).sort());
    for (const [pathname, h1] of Object.entries(EXPECTED_H1)) expect(headings(route(pathname)), pathname).toEqual([h1]);
  });

  it("titles each product route by its product name", () => {
    expect(route("/products/wick-lamp").displayTitle).toBe("Wick Lamp");
  });

  it("materialises all 12 product cards on the catalog", () => {
    const cards = nodes(route("/products")).filter((item) => item.componentId === "shop.product-card");
    expect(cards.map((card) => card.props.slug).sort()).toEqual(PRODUCT_SLUGS);
    expect(new Set(cards.map((card) => card.props.category))).toEqual(new Set(["desk", "carry", "light"]));
  });

  it("narrows each shelf to its own four products and the home grid to the four featured", () => {
    for (const shelf of ["desk", "carry", "light"]) {
      const cards = nodes(route(`/${shelf}`)).filter((item) => item.componentId === "shop.product-card");
      expect(cards, shelf).toHaveLength(4);
      expect(cards.every((card) => card.props.category === shelf), shelf).toBe(true);
    }
    const featured = nodes(route("/")).filter((item) => item.componentId === "shop.product-card");
    expect(featured.map((card) => card.props.slug)).toEqual(["field-pen", "ledger-notebook", "sling-pouch", "wick-lamp"]);
    expect(nodes(route("/")).filter((item) => item.componentId === "shop.category-tile").map((tile) => tile.props.href)).toEqual(["/desk", "/carry", "/light"]);
    expect(nodes(route("/faq")).filter((item) => item.componentId === "shop.faq-item")).toHaveLength(8);
  });

  it("resolves every product route's images to pinned uploaded-assets URLs", () => {
    for (const slug of PRODUCT_SLUGS) {
      const all = nodes(route(`/products/${slug}`));
      const gallery = all.filter((item) => item.componentId === "shop.gallery-image" && item.props.src !== "");
      expect(gallery.length, slug).toBeGreaterThanOrEqual(1);
      const sources = all.flatMap((item) => (typeof item.props.src === "string" && item.props.src !== "" ? [item.props.src] : []));
      for (const src of sources) expect(src, slug).toMatch(/^\/uploaded-assets\/sha256-[a-f0-9]{64}\.webp$/);
    }
    const withSecondImage = PRODUCT_SLUGS.filter((slug) => nodes(route(`/products/${slug}`)).filter((item) => item.componentId === "shop.gallery-image" && item.props.src !== "").length === 2);
    expect(withSecondImage).toEqual(["field-pen", "ledger-notebook", "wick-lamp"]);
    expect(compiled.assetFiles).toHaveLength(16);
  });

  it("puts the cart and checkout mocks in the sitemap and its navigation", () => {
    expect(nodes(route("/cart")).map((item) => item.componentId)).toEqual(expect.arrayContaining(["shop.cart-page", "shop.cart-summary", "shop.demo-note"]));
    expect(nodes(route("/checkout")).map((item) => item.componentId)).toEqual(expect.arrayContaining(["shop.checkout-form", "shop.cart-summary", "shop.demo-note"]));
    const footer = compiled.build.navigation.footer.map((item) => item.label);
    expect(footer).toEqual(["About", "FAQ", "Cart", "Checkout"]);
    expect(compiled.build.navigation.primary.map((item) => item.label)).toEqual(["All products", "About"]);
  });

  it("fills the header and the footer of every page from the same entries", () => {
    for (const { pathname, composition } of compiled.build.routes) {
      const frame = composition.linkedSource!.document.root;
      const inside = (part: CompositionNode, componentId: string, prop: string) => within([part]).filter((item) => item.componentId === componentId).map(({ props }) => props[prop]);
      const [header, foot] = [frame[0]!, frame.at(-1)!];
      expect(inside(header, "shop.nav-link", "label"), pathname).toEqual(["Desk", "Carry", "Light", "All products", "About"]);
      expect(inside(header, "shop.cart-button", "label"), pathname).toEqual(["Cart"]);
      expect(inside(foot, "shop.nav-link", "label"), pathname).toEqual(["About", "FAQ", "Cart", "Checkout"]);
      expect(inside(foot, "shop.footer", "creditLabel"), pathname).toEqual(["Built with zudo-composer"]);
    }
  });

  it("declares the image fields as asset-use rather than raw url/object fields", () => {
    const contentProvider = compiled.project.providers.content[0];
    const categoriesModel = contentProvider?.models.find(({ id }) => id === "categories");
    const productsModel = contentProvider?.models.find(({ id }) => id === "products");
    expect(categoriesModel?.document.fields.find(({ key }) => key === "image")).toMatchObject({ kind: "asset-use", use: "image", required: true });
    expect(productsModel?.document.fields.find(({ key }) => key === "image1")).toMatchObject({ kind: "asset-use", use: "image", required: true });
    expect(productsModel?.document.fields.find(({ key }) => key === "image2")).toMatchObject({ kind: "asset-use", use: "image", required: false });
  });

  it("declares product routes without adding unknown or synthetic not-found routes", () => {
    for (const pathname of ["/products/nope", "/sale", "/404"]) expect(compiled.build.routes.find((candidate) => candidate.pathname === pathname), pathname).toBeUndefined();
    expect(route("/products/field-pen").pathname).toBe("/products/field-pen");
    const compositionIds = compiled.project.providers.compositions.flatMap((provider) => provider.records.map((record) => record.id));
    expect(compositionIds.filter((id) => /404|not-found/.test(id))).toEqual([]);
  });
});

it("changes only bound Wick Lamp prices across the compiled Nightjar routes", async () => {
  const source = resolve(packageRoot, "site-project.json");
  const original = await readFile(source, "utf8");
  const project = structuredClone(compiled.project);
  const product = project.providers.content.find(provider => provider.id === "content-filesystem")!.entries.find(entry => entry.id === "wick-lamp")!;
  expect(product.values["products-price"]).toBe(148);
  product.values["products-price"] = 151;
  const directory = await mkdtemp(resolve(tmpdir(), "nightjar-price-"));
  try {
    const projectPath = resolve(directory, "candidate.json");
    await writeFile(projectPath, JSON.stringify(project));
    const candidate = await compileStaticSite({ projectPath, pack: componentPack, assetsStoreRoot: resolve(packageRoot, "cms/assets") });
    expect(candidate.build.routes.map(r => r.pathname)).toEqual(compiled.build.routes.map(r => r.pathname));
    const affected = new Map<string, number>();
    for (const actual of candidate.build.routes) {
      const expected = structuredClone(route(actual.pathname));
      for (const node of nodes(expected)) {
        const card = node.componentId === "shop.product-card" && node.props.slug === "wick-lamp";
        const detail = actual.pathname === "/products/wick-lamp" && ["product-price", "product-cart"].includes(node.id);
        if (!card && !detail) continue;
        expect(node.props.price).toBe(148);
        node.props.price = 151;
        affected.set(actual.pathname, (affected.get(actual.pathname) ?? 0) + 1);
      }
      expect(actual.composition.document, actual.pathname).toEqual(expected.composition.document);
    }
    expect(affected.get("/")).toBe(1);
    expect(affected.get("/products")).toBe(1);
    expect(affected.get("/light")).toBe(1);
    expect(affected.get("/products/wick-lamp")).toBe(3);
    expect(affected.size).toBe(15);
    expect([...affected.values()].reduce((a, b) => a + b, 0)).toBe(17);
    expect(await readFile(source, "utf8")).toEqual(original);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("publishes a fourth shelf in order, with a distinct record id, address and label", async () => {
  const project = structuredClone(compiled.project);
  const { entries, id: providerId } = project.providers.content[0]!;
  const shelf = structuredClone(entries.find(entry => entry.id === "desk")!);
  shelf.id = "fourth";
  Object.assign(shelf.values, { "categories-slug": "outside", "categories-name": "Field kit", "categories-order": 0 });
  entries.push(shelf);
  entries.find(entry => entry.id === "field-pen")!.values["products-category"] = { providerId, modelId: "categories", recordId: shelf.id };
  const directory = await mkdtemp(resolve(tmpdir(), "shop-shelf-"));
  try {
    const projectPath = resolve(directory, "candidate.json");
    await writeFile(projectPath, JSON.stringify(project));
    const result = await compileStaticSite({ projectPath, pack: componentPack, assetsStoreRoot: resolve(packageRoot, "cms/assets") });
    const at = (path: string) => nodes(result.build.routes.find(route => route.pathname === path)!);
    const cards = (path: string) => at(path).filter(item => item.componentId === "shop.product-card");
    expect(cards("/outside").map(card => card.props.slug)).toEqual(["field-pen"]);
    expect(cards("/desk").map(card => card.props.slug)).not.toContain("field-pen");
    expect(cards("/products").find(card => card.props.slug === "field-pen")?.props).toMatchObject({ category: "outside", categoryName: "Field kit" });
    expect(at("/").filter(item => item.componentId === "shop.category-tile").map(item => item.props.href)).toEqual(["/outside", "/desk", "/carry", "/light"]);
    expect(at("/products").filter(item => item.componentId === "shop.category-filter").map(item => item.props.label)).toEqual(["Field kit", "Desk", "Light", "Carry"]);
  } finally { await rm(directory, { recursive: true }); }
});

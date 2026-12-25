# Page metadata

The title, description, keywords and social fields of a page are Content. The host
declares which fields hold them, and the editor then offers a **Metadata** tab on that
page with cards for the browser tab, the search result and the shared link. Pages
without a declaration have no such tab.

```ts
// page-metadata.ts
import type { PageMetadataBinding, SiteHead } from "zudo-composer/config";

export const site: SiteHead = {
  name: "Studio",
  origin: "https://studio.example",
  locale: "en_US",
  tagline: "Websites and tools for small teams",
  image: "/images/share.png",
};

const sitemap = { sitemapProviderId: "sitemap-filesystem", sitemapId: "main" };
const copy = { providerId: "content-filesystem", modelId: "page-copy", title: "page-title", description: "page-description", ogImage: "page-social-image" };

export const pageMetadata: PageMetadataBinding[] = [
  { ...sitemap, ...copy, pageId: "home", recordId: "home", templateId: "home", templateName: "Homepage" },
  { ...sitemap, ...copy, pageId: "about", recordId: "about", templateId: "page", templateName: "Standard page", suffix: " | Studio" },
  { ...sitemap, pageId: "note", templateId: "note", templateName: "Note", suffix: " | Studio", providerId: "content-filesystem", modelId: "notes", title: "note-title", description: "note-summary" },
];
```

Pass both to `hostDocument` in `zudo-composer.config.ts` and to the page renderer, so the
cards show what the page will really say. `createPackDocumentRenderer` takes them as they
are.

- One row names one page, and `recordId` the Entry that holds its fields. The row of a page
  made from Entries (an `entry-field` route) leaves `recordId` out: each page uses its own Entry.
- `title` is required. `description`, `keywords`, `ogTitle`, `ogDescription` and `ogImage`
  name further fields, each of them once.
- `suffix` is what the template adds after the title. The author sees it but cannot edit
  it. A title that already ends with it is not extended twice.
- `templateName` is what the author reads. `templateId` is for code.
- Declare each page once. A second row for the same page and Entry is refused.
- These values reach the browser. Keep secrets out of them.

`site` holds what is the same on every page. Without `origin`, the canonical address and
the social image are left out, since both need a full address.

A host with its own renderer can use `resolvePageMetadata` from `zudo-composer/metadata`. It
refuses incomplete or unversioned values, so call it for visitors and stay lenient in a
preview.

A host that supplies its own `sourceContent` passes the same rows as
`policy.templatePolicy.pageMetadata`, and `site` beside them.

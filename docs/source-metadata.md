# Metadata on a source-owned page

Declare editable inputs in the reviewed source policy under
`templatePolicy.pageMetadata`. Each declaration identifies one page, one
template and its existing content owner. The title field is required.
Omit the declaration for pages without editable metadata.

```json
{
  "pageMetadata": [
    {
      "sitemapProviderId": "sitemap-filesystem",
      "sitemapId": "main",
      "pageId": "home",
      "templateId": "standard",
      "providerId": "content-filesystem",
      "modelId": "copy",
      "recordId": "welcome",
      "title": "heading",
      "suffix": " | Studio",
      "description": "summary"
    }
  ]
}
```

The optional keywords, ogTitle, ogDescription and ogImage properties also
hold field IDs. Use different IDs for each input. The development server
exposes these coordinates and the locked suffix to the editor. Keep secrets
out of these public properties. The host renderer uses the same source
definition with `resolvePageMetadata` from `zudo-composer/metadata`.

Sitemap shows Metadata for an unambiguous owner. Select a field to open
its existing Content editor. The saved tag view reads the verified host
preview, so a missing render cannot be mistaken for published output.
Review legacy full titles before adopting a suffix. The binding does not
rewrite stored values or infer fields for unrelated templates.

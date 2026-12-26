import LinkedTemplate from "./composition-site-frame";

import { ArticleHeader, AuthorCard, Avatar, Container, ProseBody, RelatedArticles, Section, Stack, TagList } from "demo-blog/components";

function LocalCompositionContent() {
  return (
    <>
      <ArticleHeader avatar={<Avatar />} />
      <ProseBody dropCap={true} />
      <TagList basePath="/" />
      <AuthorCard variant="inline" />
      <Section
        rule={true}
        content={
          <>
            <Stack gap="md" />
            <RelatedArticles heading="" limit={3} />
          </>
        }
      />
      <Section rule={true} content={<Container width="measure" />} />
    </>
  );
}

export default function Composition() {
  return (
    <LinkedTemplate
      outlets={{
        "site-frame-outlet": <LocalCompositionContent />,
      }}
    />
  );
}

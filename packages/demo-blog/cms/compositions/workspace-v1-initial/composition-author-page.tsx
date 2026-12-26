import LinkedTemplate from "./composition-site-frame";

import { ArticleList, AuthorCard, Section, Stack } from "demo-blog/components";

function LocalCompositionContent() {
  return (
    <>
      <AuthorCard variant="hero" />
      <Section
        rule={true}
        content={
          <>
            <Stack gap="md" />
            <ArticleList chips={false} columns="2" mode="all" />
          </>
        }
      />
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

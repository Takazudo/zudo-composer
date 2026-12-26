import LinkedTemplate from "./composition-site-frame";

import { ArticleList, DemoNote, HomeHero, Section, SectionHeading } from "demo-blog/components";

function LocalCompositionContent() {
  return (
    <>
      <HomeHero linkHref="/about" />
      <Section
        rule={true}
        content={
          <>
            <SectionHeading as="h2" />
            <ArticleList chips={false} columns="2" mode="all" />
          </>
        }
      />
      <Section rule={true} />
      <DemoNote />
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

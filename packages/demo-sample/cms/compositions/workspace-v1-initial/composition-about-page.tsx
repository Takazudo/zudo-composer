import LinkedTemplate from "./composition-site-frame";

import { AutoGrid, Callout, ProseMd, ProseP, SectionHeading } from "@zudo-composer/ui";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="Static about eyebrow" heading="Static about heading" intro="Static about introduction" as="h1" />
      <ProseMd markdown="Static about body" />
      <AutoGrid min="16rem" gap="sm" fill={false} />
      <Callout tone="muted" title="Static about callout title">
        <ProseP>{"Static about callout"}</ProseP>
      </Callout>
    </>
  );
}

export default function Composition() {
  return (
    <LinkedTemplate
      outlets={{
        "main-content": <LocalCompositionContent />,
      }}
    />
  );
}

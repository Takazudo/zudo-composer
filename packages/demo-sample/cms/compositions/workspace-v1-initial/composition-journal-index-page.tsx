import LinkedTemplate from "./composition-site-frame";

import { AutoGrid, Callout, ProseP, SectionHeading } from "@zudo-composer/ui";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="Static journal eyebrow" heading="Static journal heading" intro="Static journal introduction" as="h1" />
      <AutoGrid min="18rem" gap="md" fill={false} />
      <Callout tone="muted" title="Static journal callout title">
        <ProseP>{"Static journal callout"}</ProseP>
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

import LinkedTemplate from "./composition-site-frame";

import { ProseMd, ProseP, SectionHeading, Stack } from "@zudo-composer/ui";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="Studio journal" heading="Static journal heading" intro="Static journal introduction" as="h1" />
      <ProseP>{"Static publication date"}</ProseP>
      <ProseMd markdown="Static journal body" />
      <Stack direction="vertical" gap="md" align="stretch" justify="start" />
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

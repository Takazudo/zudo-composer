import LinkedTemplate from "./composition-site-frame";

import { AutoGrid, Callout, PlaceholderBox, ProseMd, ProseP, SectionHeading, SplitLayout, Stack } from "@zudo-composer/ui";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="Static services eyebrow" heading="Static services heading" intro="Static services introduction" as="h1" />
      <SplitLayout
        ratio="60/40"
        gap="lg"
        left={
          <Stack direction="vertical" gap="md" align="start" justify="start">
            <PlaceholderBox label="Static picture note" aspect="16/9" size="lg" />
            <ProseMd markdown="Static services engagement" />
          </Stack>
        }
        right={
          <Stack direction="vertical" gap="md" align="start" justify="start">
            <ProseP>{"Static team fact"}</ProseP>
            <ProseP>{"Static length fact"}</ProseP>
            <ProseP>{"Static billing fact"}</ProseP>
          </Stack>
        }
      />
      <AutoGrid min="16rem" gap="split" fill={true} />
      <Callout tone="note" title="Static services callout title">
        <ProseP>{"Static services callout"}</ProseP>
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

import LinkedTemplate from "./composition-site-frame";

import { AutoGrid, Callout, Card, CtaButton, PlaceholderBox, ProseMd, ProseP, SectionHeading, SplitLayout, Stack } from "@zudo-composer/ui";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="Services" heading="Static services heading" intro="Static services introduction" as="h1" />
      <SplitLayout
        ratio="60/40"
        gap="lg"
        left={
          <Stack direction="vertical" gap="md" align="start" justify="start">
            <PlaceholderBox label="Interface review sketches" aspect="16/9" size="lg" />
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
      <AutoGrid min="16rem" gap="split" fill={true}>
        <Card title="Direction" variant="accent" padding="lg">
          <ProseP>{"A two-week framing sprint that ends in a written brief your team can act on."}</ProseP>
          <ProseP>{"Starts from two weeks, one fixed fee."}</ProseP>
          <CtaButton href="/about" variant="secondary" arrow={true}>{"Ask about Direction"}</CtaButton>
        </Card>
        <Card title="Design" variant="default" padding="md">
          <ProseP>{"Interface and content design in weekly visible cycles, reviewed with the people who will use it."}</ProseP>
          <ProseP>{"Starts from four weekly cycles."}</ProseP>
          <CtaButton href="/about" variant="secondary" arrow={true}>{"Ask about Design"}</CtaButton>
        </Card>
        <Card title="Delivery" variant="muted" padding="md">
          <ProseP>{"Build, handoff and review points on a fixed rhythm, so your team can maintain the result."}</ProseP>
          <ProseP>{"Starts from six weekly cycles."}</ProseP>
          <CtaButton href="/about" variant="secondary" arrow={true}>{"Ask about Delivery"}</CtaButton>
        </Card>
      </AutoGrid>
      <Callout tone="note" title="A flexible starting point">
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

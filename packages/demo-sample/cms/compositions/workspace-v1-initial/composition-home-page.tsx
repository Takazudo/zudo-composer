import LinkedTemplate from "./composition-site-frame";

import { AutoGrid, Callout, CtaButton, Hero, ProseMd, ProseP, SectionHeading, SplitLayout, Stack } from "@zudo-composer/ui";

function LocalCompositionContent() {
  return (
    <>
      <Hero eyebrow="Static home eyebrow" heading="Static home heading" lead="Static home lead" variant="primary" actions={[{"href":"/services","label":"See our services","variant":"primary"},{"href":"/journal","label":"Read the journal","variant":"secondary"}]} />
      <SplitLayout
        ratio="40/60"
        gap="lg"
        left={<ProseMd markdown="Static home picture" />}
        right={
          <Stack direction="vertical" gap="sm" align="start" justify="start">
            <ProseP>{"Static home introduction"}</ProseP>
            <ProseP>{"Static home method"}</ProseP>
            <CtaButton href="/about" variant="secondary" arrow={true}>{"Static about link"}</CtaButton>
          </Stack>
        }
      />
      <SectionHeading eyebrow="Static journal teaser eyebrow" heading="Static journal teaser heading" intro="Static journal teaser introduction" as="h2" />
      <AutoGrid min="18rem" gap="md" fill={false} />
      <Callout tone="muted" title="Static home callout title">
        <ProseP>{"Static home callout"}</ProseP>
        <CtaButton href="/about" variant="secondary" arrow={false}>{"Static contact link"}</CtaButton>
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

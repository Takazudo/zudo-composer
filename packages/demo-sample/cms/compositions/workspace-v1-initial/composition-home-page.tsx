import LinkedTemplate from "./composition-site-frame";

import { AutoGrid, Callout, Card, CtaButton, Hero, ProseMd, ProseP, SectionHeading, SplitLayout, Stack } from "@zudo-composer/ui";

function LocalCompositionContent() {
  return (
    <>
      <Hero eyebrow="Sample Studio" heading="Static home heading" lead="Static home lead" variant="primary" actions={[{"href":"/services","label":"See our services","variant":"primary"},{"href":"/journal","label":"Read the journal","variant":"secondary"}]} />
      <SplitLayout
        ratio="40/60"
        gap="lg"
        left={<ProseMd markdown="![A bright studio worktable with paper sketches, a closed laptop and a pot of pencils](/uploaded-assets/asset-assets-d69f531b-c600-45c5-a6bf-13d40a19b734)" />}
        right={
          <Stack direction="vertical" gap="sm" align="start" justify="start">
            <ProseP>{"Static home introduction"}</ProseP>
            <ProseP>{"Static home method"}</ProseP>
            <CtaButton href="/about" variant="secondary" arrow={true}>{"How we work"}</CtaButton>
          </Stack>
        }
      />
      <SectionHeading eyebrow="Recent notes" heading="Static journal teaser heading" intro="Static journal teaser introduction" as="h2" />
      <AutoGrid min="18rem" gap="md" fill={false}>
        <Card title="Start with the question" variant="accent" padding="md">
          <ProseP>{"Before choosing a format or feature, name the question the work must answer."}</ProseP>
          <CtaButton href="/journal/start-with-the-question" variant="secondary" arrow={true}>{"Read about questions"}</CtaButton>
        </Card>
        <Card title="Map the moving parts" variant="default" padding="md">
          <ProseP>{"A lightweight map can reveal where timing, ownership, and information need attention."}</ProseP>
          <CtaButton href="/journal/map-the-moving-parts" variant="secondary" arrow={true}>{"Read about mapping"}</CtaButton>
        </Card>
        <Card title="Review in small loops" variant="default" padding="md">
          <ProseP>{"Small reviews turn abstract agreement into specific, timely feedback."}</ProseP>
          <CtaButton href="/journal/review-in-small-loops" variant="secondary" arrow={true}>{"Read about reviews"}</CtaButton>
        </Card>
      </AutoGrid>
      <Callout tone="muted" title="Static home callout title">
        <ProseP>{"Static home callout"}</ProseP>
        <CtaButton href="/about" variant="secondary" arrow={false}>{"Start a conversation"}</CtaButton>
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

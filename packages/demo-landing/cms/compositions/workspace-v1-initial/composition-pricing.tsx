import LinkedTemplate from "./composition-site-frame";

import { ComparisonNote, FaqAccordion, Section, SectionHeading, Stack } from "demo-landing/components";

function LocalCompositionContent() {
  return (
    <>
      <Section anchor="" band={false} content={<SectionHeading eyebrow="" intro="" as="h1" align="center" />} />
      <Section anchor="" band={false} content={<ComparisonNote />} />
      <Section
        anchor=""
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h2" align="center" />
            <FaqAccordion allowMultiple={false} />
          </>
        }
      />
      <Stack gap="md" align="start" />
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

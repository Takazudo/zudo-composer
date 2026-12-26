import LinkedTemplate from "./composition-site-frame";

import { FeatureGrid, Image, Prose, Section, SectionHeading, Split, Stack } from "demo-landing/components";

function LocalCompositionContent() {
  return (
    <>
      <Section
        anchor=""
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h1" align="center" />
            <FeatureGrid columns="3" />
          </>
        }
      />
      <Section
        anchor=""
        band={false}
        content={
          <Split
            ratio="1/1"
            reverse={false}
            media={<Image aspect="16/10" />}
            copy={
              <>
                <SectionHeading eyebrow="" intro="" as="h2" align="start" />
                <Prose />
              </>
            }
          />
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

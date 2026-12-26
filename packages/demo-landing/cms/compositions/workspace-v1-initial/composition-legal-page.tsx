import LinkedTemplate from "./composition-site-frame";

import { Container, Prose, Section, SectionHeading } from "demo-landing/components";

function LocalCompositionContent() {
  return (
    <>
      <Section
        anchor=""
        band={false}
        content={
          <Container
            width="narrow"
            content={
              <>
                <SectionHeading eyebrow="Legal" intro="" as="h1" align="start" />
                <Prose />
              </>
            }
          />
        }
      />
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

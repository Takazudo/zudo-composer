import LinkedTemplate from "./composition-site-frame";

import { ContactForm, Image, Prose, Section, SectionHeading, Split } from "demo-landing/components";

function LocalCompositionContent() {
  return (
    <>
      <Section
        anchor=""
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h1" align="start" />
            <Split ratio="1/1" reverse={false} media={<Image aspect="4/3" />} copy={<Prose />} />
          </>
        }
      />
      <Section
        anchor="contact"
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h2" align="center" />
            <ContactForm />
          </>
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

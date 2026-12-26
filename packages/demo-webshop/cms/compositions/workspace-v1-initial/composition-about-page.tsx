import LinkedTemplate from "./composition-site-frame";

import { ContactForm, Image, Prose, Section, SectionHeading, Split } from "demo-webshop/components";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="" intro="" as="h1" />
      <Split ratio="1/1" left={<Image aspect="4/3" />} right={<Prose />} />
      <Section tone="bg">
        <ContactForm />
      </Section>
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

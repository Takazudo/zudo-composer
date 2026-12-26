import LinkedTemplate from "./composition-site-frame";

import { FaqAccordion, SectionHeading } from "demo-webshop/components";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="" intro="" as="h1" />
      <FaqAccordion allowMultiple={false} />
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

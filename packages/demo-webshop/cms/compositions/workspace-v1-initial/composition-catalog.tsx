import LinkedTemplate from "./composition-site-frame";

import { ProductGrid, SectionHeading } from "demo-webshop/components";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="" intro="" as="h1" />
      <ProductGrid toolbar={true} chips={true} pageSize={8} defaultSort="featured" />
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

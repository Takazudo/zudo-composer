import LinkedTemplate from "./composition-site-frame";

import { Grid, Hero, Newsletter, ProductGrid, Section, SectionHeading } from "demo-webshop/components";

function LocalCompositionContent() {
  return (
    <>
      <Hero primaryHref="/products" secondaryHref="/about" variant="display" />
      <Section tone="bg">
        <SectionHeading eyebrow="" intro="" as="h2" />
        <ProductGrid toolbar={false} chips={false} pageSize={4} defaultSort="featured" />
      </Section>
      <Section tone="bg">
        <SectionHeading eyebrow="" intro="" as="h2" />
        <Grid columns="3" gap="lg" />
      </Section>
      <Section tone="surface">
        <Newsletter />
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

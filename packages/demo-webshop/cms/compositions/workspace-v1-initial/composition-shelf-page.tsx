import LinkedTemplate from "./composition-category-page";

import { Hero, ProductGrid } from "demo-webshop/components";

function LocalCompositionContent() {
  return (
    <>
      <Hero eyebrow="Shelf" primaryLabel="" secondaryLabel="" variant="compact" />
      <ProductGrid toolbar={true} chips={false} pageSize={8} defaultSort="featured" />
    </>
  );
}

export default function Composition() {
  return (
    <LinkedTemplate
      outlets={{
        "category-page-outlet": <LocalCompositionContent />,
      }}
    />
  );
}

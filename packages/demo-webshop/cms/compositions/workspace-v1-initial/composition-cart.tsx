import LinkedTemplate from "./composition-site-frame";

import { CartPage, CartSummary, DemoNote, SectionHeading } from "demo-webshop/components";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="" intro="" as="h1" />
      <CartPage emptyHref="/products" />
      <CartSummary shipping={8} currency="USD" checkoutHref="/checkout" readOnly={false} />
      <DemoNote />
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

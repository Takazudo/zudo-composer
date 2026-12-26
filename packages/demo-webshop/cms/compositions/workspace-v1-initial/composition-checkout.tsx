import LinkedTemplate from "./composition-site-frame";

import { CartSummary, CheckoutForm, DemoNote, SectionHeading, Split } from "demo-webshop/components";

function LocalCompositionContent() {
  return (
    <>
      <SectionHeading eyebrow="" intro="" as="h1" />
      <Split ratio="3/2" left={<CheckoutForm />} right={<CartSummary shipping={8} currency="USD" checkoutHref="/checkout" readOnly={true} />} />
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

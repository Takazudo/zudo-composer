import LinkedTemplate from "./composition-site-frame";

import { Callout, PageHeading, ProseBody } from "demo-blog/components";

function LocalCompositionContent() {
  return (
    <>
      <PageHeading />
      <ProseBody dropCap={false} />
      <Callout tone="soft" />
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

import LinkedTemplate from "./composition-site-frame";

import { DemoNote, PageHeading, ProseBody, Stack } from "demo-blog/components";

function LocalCompositionContent() {
  return (
    <>
      <PageHeading />
      <ProseBody dropCap={false} />
      <Stack gap="md" />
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

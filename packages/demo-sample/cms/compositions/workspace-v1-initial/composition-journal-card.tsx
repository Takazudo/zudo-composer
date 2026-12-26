import { Card, CtaButton, ProseP } from "@zudo-composer/ui";

export default function Composition() {
  return (
    <>
      <Card title="Static article heading" padding="md">
        <ProseP>{"Static publication date"}</ProseP>
        <ProseP>{"Static article introduction"}</ProseP>
        <CtaButton href="/journal" variant="secondary" arrow={true}>{"Static link"}</CtaButton>
      </Card>
    </>
  );
}

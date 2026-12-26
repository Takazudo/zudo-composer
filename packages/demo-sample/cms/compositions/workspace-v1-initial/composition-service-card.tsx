import { Card, CtaButton, ProseP } from "@zudo-composer/ui";

export default function Composition() {
  return (
    <>
      <Card title="Static service name" padding="md">
        <ProseP>{"Static service description"}</ProseP>
        <ProseP>{"Static service price"}</ProseP>
        <CtaButton href="/about" variant="secondary" arrow={true}>{"Static link"}</CtaButton>
      </Card>
    </>
  );
}

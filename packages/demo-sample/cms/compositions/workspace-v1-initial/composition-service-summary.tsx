import { Card, ProseP } from "@zudo-composer/ui";

export default function Composition() {
  return (
    <>
      <Card title="Static service name" variant="muted" padding="sm">
        <ProseP>{"Static service summary"}</ProseP>
      </Card>
    </>
  );
}

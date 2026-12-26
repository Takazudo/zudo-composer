import { Callout, CtaButton } from "@zudo-composer/ui";

export default function Composition() {
  return (
    <>
      <Callout tone="muted" title="Static more notes title">
        <CtaButton href="/journal" variant="secondary" arrow={false}>{"Static journal link"}</CtaButton>
      </Callout>
    </>
  );
}

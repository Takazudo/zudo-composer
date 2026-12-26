import { Container, Header, Stack } from "demo-landing/components";

export type CompositionOutlets = {
  "site-frame-outlet"?: import("@takazudo/zfb/zudo-react").Child;
};

export default function Composition({ outlets = {} }: { outlets?: CompositionOutlets }) {
  return (
    <>
      <Header brand="Orrery" brandHref="/" />
      <Container width="page" content={outlets["site-frame-outlet"]} />
      <Stack gap="md" align="start" />
    </>
  );
}

import { Container, Header, Stack } from "demo-webshop/components";

export type CompositionOutlets = {
  "site-frame-outlet"?: import("@takazudo/zfb/zudo-react").Child;
};

export default function Composition({ outlets = {} }: { outlets?: CompositionOutlets }) {
  return (
    <>
      <Header brand="Nightjar Supply" brandHref="/" />
      <Container width="page">
        {outlets["site-frame-outlet"]}
      </Container>
      <Stack gap="md" align="stretch" />
    </>
  );
}

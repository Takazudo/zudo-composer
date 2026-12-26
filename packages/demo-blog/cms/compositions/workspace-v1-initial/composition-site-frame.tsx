import { Container, Header, Stack } from "demo-blog/components";

export type CompositionOutlets = {
  "site-frame-outlet"?: import("@takazudo/zfb/zudo-react").Child;
};

export default function Composition({ outlets = {} }: { outlets?: CompositionOutlets }) {
  return (
    <>
      <Header brand="Margin Notes" brandHref="/" />
      <Container width="page" content={outlets["site-frame-outlet"]} />
      <Stack gap="md" />
    </>
  );
}

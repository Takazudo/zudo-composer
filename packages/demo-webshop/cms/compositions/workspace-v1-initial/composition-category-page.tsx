import { CategoryBody, Container, Header, Stack } from "demo-webshop/components";

export type CompositionOutlets = {
  "category-page-outlet"?: import("@takazudo/zfb/zudo-react").Child;
};

export default function Composition({ outlets = {} }: { outlets?: CompositionOutlets }) {
  return (
    <>
      <Header brand="Nightjar Supply" brandHref="/" />
      <Container width="page">
        <CategoryBody>
          {outlets["category-page-outlet"]}
        </CategoryBody>
      </Container>
      <Stack gap="md" align="stretch" />
    </>
  );
}

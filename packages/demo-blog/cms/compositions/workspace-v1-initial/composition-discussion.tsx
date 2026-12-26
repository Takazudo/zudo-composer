import { CommentForm, CommentList, DemoNote, SectionHeading } from "demo-blog/components";

export default function Composition() {
  return (
    <>
      <SectionHeading eyebrow="" as="h2" />
      <CommentList />
      <CommentForm />
      <DemoNote />
    </>
  );
}

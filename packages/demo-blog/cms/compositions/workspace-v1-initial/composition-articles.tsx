import LinkedTemplate from "./composition-site-frame";

import { ArticleList, PageHeading } from "demo-blog/components";

function LocalCompositionContent() {
  return (
    <>
      <PageHeading />
      <ArticleList chips={true} columns="3" mode="all" tagOptions={["craft","attention","tools"]} />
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

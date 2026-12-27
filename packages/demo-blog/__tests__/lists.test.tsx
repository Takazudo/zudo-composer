// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Tag, ArticleCard, ArticleList, Comment, CommentList, RelatedArticles } from "../components/pack";
import { fireEvent, render, settle } from "./render";

// Cards are materialised child nodes in the list's slot, exactly as a collection
// attachment delivers them; the list filters by context, never by array prop.
const tags = (variant: "card" | "filter", ...slugs: string[]) => slugs.map(slug => <Tag key={slug} label={slug} slug={slug} variant={variant} />);
const cards = () => [
  <ArticleCard key="a" title="Sharpen before you cut" slug="sharpen-before-you-cut" filterSlugs="craft tools" tags={tags("card", "craft")} />,
  <ArticleCard key="b" title="The quiet hour" slug="the-quiet-hour" filterSlugs="attention" tags={tags("card", "attention")} />,
  <ArticleCard key="c" title="Reading slowly on purpose" slug="reading-slowly-on-purpose" filterSlugs="attention craft" tags={tags("card", "attention")} />,
  <ArticleCard key="d" title="Notes that survive the week" slug="notes-that-survive-the-week" filterSlugs="tools" tags={tags("card", "tools")} />,
];

function visibleTitles(container: Element): string[] {
  return [...container.querySelectorAll("article")].filter((article) => !article.hidden).map((article) => article.querySelector("h3")!.textContent!);
}

afterEach(() => {
  history.replaceState(null, "", "/");
});

describe("blog.article-list tag filter", () => {
  it("hides cards whose tags miss the active chip and counts the visible ones", async () => {
    const { container, getByRole, getByText } = render(<ArticleList chips filters={tags("filter", "craft", "tools", "attention")} articles={cards()} />);
    await settle();
    expect(visibleTitles(container)).toHaveLength(4);
    expect(getByText("4 articles")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "craft" }));
    await settle();
    expect(visibleTitles(container)).toEqual(["Sharpen before you cut", "Reading slowly on purpose"]);
    expect(getByText("2 articles")).toBeTruthy();
    expect(getByRole("button", { name: "craft" }).getAttribute("aria-pressed")).toBe("true");
    expect(location.search).toBe("?tag=craft");

    fireEvent.click(getByRole("button", { name: "All" }));
    await settle();
    expect(visibleTitles(container)).toHaveLength(4);
    expect(location.search).toBe("");
  });

  it("starts from the ?tag= query and shows the empty text when nothing matches", async () => {
    history.replaceState(null, "", "/site/articles?tag=tools");
    const { container, getByText } = render(<ArticleList chips filters={tags("filter", "craft", "tools", "gardening")} articles={cards()} />);
    await settle();
    expect(visibleTitles(container)).toEqual(["Sharpen before you cut", "Notes that survive the week"]);
    fireEvent.click(getByText("gardening"));
    await settle();
    expect(visibleTitles(container)).toEqual([]);
    expect(getByText("No articles here yet.")).toBeTruthy();
  });

  it("ignores the query when chips are off", async () => {
    history.replaceState(null, "", "/site?tag=tools");
    const { container } = render(<ArticleList articles={cards()} />);
    await settle();
    expect(visibleTitles(container)).toHaveLength(4);
  });

  it("leaves out the page's own article in exclude-route mode", async () => {
    history.replaceState(null, "", "/site/articles/the-quiet-hour");
    const { container } = render(<ArticleList mode="exclude-route" articles={cards()} />);
    await settle();
    expect(visibleTitles(container)).toEqual(["Sharpen before you cut", "Reading slowly on purpose", "Notes that survive the week"]);
  });

  it("renders a card with no host list visibly", async () => {
    const { container } = render(<ArticleCard title="Alone" tags={tags("card", "craft")} />);
    await settle();
    expect(visibleTitles(container)).toEqual(["Alone"]);
  });
});

describe("blog.related-articles", () => {
  it("hides the current article and caps the row at the limit", async () => {
    history.replaceState(null, "", "/site/articles/sharpen-before-you-cut");
    const { container } = render(<RelatedArticles limit={2} articles={cards()} />);
    await settle();
    expect(visibleTitles(container)).toEqual(["The quiet hour", "Reading slowly on purpose"]);
  });
});

describe("blog.comment-list", () => {
  it("shows the comments it is given, without the empty text", async () => {
    const { container, queryByText } = render(
      <CommentList comments={[
        <Comment key="1" name="Ana" body="On the quiet hour." />,
        <Comment key="2" name="Ben" body="On the hour before email." />,
      ]} />,
    );
    await settle();
    expect([...container.querySelectorAll("li")].map((item) => item.querySelector("p")!.textContent)).toEqual(["Ana", "Ben"]);
    expect(queryByText("No comments yet.")).toBeNull();
  });

  it("shows the empty text without a comment", async () => {
    const { getByText } = render(<CommentList comments={[]} />);
    await settle();
    expect(getByText("No comments yet.")).toBeTruthy();
  });
});

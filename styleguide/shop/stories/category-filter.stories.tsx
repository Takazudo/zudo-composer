import type { Story } from "../preview/story-types";
import { packDefaults, storyMeta, showcase } from "./showcases";

export default storyMeta("shop.category-filter");

export const PackDefaults: Story = {
  name: "Pack defaults",
  render: () => packDefaults("shop.category-filter"),
};

export const WithContent: Story = {
  name: "With content",
  render: () => showcase("shop.category-filter", false),
};

export const Example: Story = {
  name: "In context",
  render: () => showcase("shop.category-filter", true),
};

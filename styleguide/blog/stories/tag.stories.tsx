import type { Story } from "../preview/story-types";
import { packDefaults, storyMeta, showcase } from "./showcases";

export default storyMeta("blog.tag");
export const PackDefaults: Story = { name: "Pack defaults", render: () => packDefaults("blog.tag") };
export const WithContent: Story = { name: "With content", render: () => showcase("blog.tag", false) };
export const Example: Story = { name: "In context", render: () => showcase("blog.tag", true) };

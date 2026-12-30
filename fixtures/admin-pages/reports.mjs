export function mount(root, context) {
  const heading = root.ownerDocument.createElement("h1");
  heading.textContent = "Reports for " + context.projectId;
  root.append(heading);
  context.button(root, "Preview home", () => context.preview("/"));
}

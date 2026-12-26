// Vitest's stand-in for `virtual:hosted-authoring-app`; a spec that opens a CMS editor mocks it with its own server.
export const hostedAuthoring = {
  authoringBase: "/api/authoring", workspaceId: "test", label: "CMS workspace", hostPages: false,
  accountLinks: [], siteFiles: { files: [], truncated: false },
};

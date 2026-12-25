declare module "virtual:hosted-authoring-app" {
  /** Where the hosted authoring server answers, and the one workspace it serves. Fixed when the editor is built. */
  export const hostedAuthoring: {
    authoringBase: string;
    workspaceId: string;
    label: string;
    /** The host has a document renderer, so the server draws the preview pages (`POST <authoringBase>/pages`). */
    hostPages: boolean;
    /** The site's own public files, listed read-only in Assets; the host serves them at their URLs. */
    /** The host's pages for the signed-in person, shown in the editor's account menu. */
    accountLinks: Array<{ label: string; href: string; method?: "get" | "post" }>;
    siteFiles: { files: Array<{ path: string; url: string; mimeType: string; byteLength: number; updatedAt: string }>; truncated: boolean };
  };
}

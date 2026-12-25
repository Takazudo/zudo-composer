declare module "virtual:hosted-authoring-app" {
  /** Where the hosted authoring server answers, and the one workspace it serves. Fixed when the editor is built. */
  export const hostedAuthoring: {
    authoringBase: string;
    workspaceId: string;
    label: string;
    /** The host has a document renderer, so the server draws the preview pages (`POST <authoringBase>/pages`). */
    hostPages: boolean;
  };
}

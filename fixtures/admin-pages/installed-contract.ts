// Compile outside the repository against the installed public declarations.
import { defineComposerConfig } from "zudo-composer/config";
import { createHostedAuthoringServer } from "zudo-composer/hosted-authoring/server";
import { startComposerDevServer } from "zudo-composer";

const pages = [{ id: "inventory", label: "Inventory", prefix: "/inventory", icon: "layers",
  module: "example/inventory", permissions: ["stock.read"] }] as const;
const config = defineComposerConfig({ pack: "example/components", adminPages: pages });
type Registration = NonNullable<Parameters<typeof createHostedAuthoringServer>[0]["adminPages"]>;
const registration: Registration = {
  pages: config.adminPages!,
  service: { async authorize() { return { actorId: "editor", projectId: "stationery", locale: "en", grants: ["stock.read"] }; } },
};
const dev: NonNullable<Parameters<typeof startComposerDevServer>[0]> = { adminPageService: registration.service };
void dev;

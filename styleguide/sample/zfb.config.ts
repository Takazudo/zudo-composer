import { defineConfig } from "@takazudo/zfb/config";
import { zudoDoc } from "@takazudo/zudo-doc/config";
import { withZudoSg } from "@takazudo/zudo-sg/config";
import zudoSgConfig from "./zudo-sg.config.mjs";

const preset = zudoDoc({
  siteName: "Sample Styleguide",
  base: "/",
  port: 4397,
  mermaid: false,
  // zudo-doc 10+ renders Graphite for an omitted or "default" themePack; keep Classic.
  themePack: "classic",
  strictContentBridge: true,
  // Bundling follows `bundleZdtp ?? designTokenPanel`; this host never
  // sets `designTokenPanel`, so without this the zdtp loader resolves to
  // zudo-doc's throwing stub and the engine's preview token panel
  // (opened from the header trigger `withZudoSg` injects) rejects at
  // runtime (zudolab/zudo-doc#4261).
  bundleZdtp: true,
  // Mounts the preview token panel bootstrap on every package-owned
  // route (/components/*, /tokens), not just this host's host-owned
  // `/`. See pages/lib/_chrome-bindings.tsx.
  chromeBindingsModule: "./pages/lib/_chrome-bindings.tsx",
});
// Normalize the public preset's optional false Wind switch for SG composition.
const { wind, ...basePreset } = preset;
export default defineConfig(
  withZudoSg(
    {
      ...basePreset,
      ...(wind
        ? {
            wind: {
              ...wind,
              sources: {
                ...wind.sources,
                // Product classes belong to the separately compiled Tailwind
                // preview. Preserve the preset's shell roots and exclusions.
                exclude: [
                  ...(wind.sources?.exclude ?? []),
                  "preview/**",
                  "stories/**",
                  "src/styles/preview-entry.css",
                ],
              },
            },
          }
        : {}),
      plugins: [
        ...(basePreset.plugins ?? []),
        { name: "./scripts/preview-server.ts" },
      ],
    },
    zudoSgConfig,
  ),
);

export const DEMOS_LANE_NAMES = ["sample", "webshop", "landing", "blog"] as const;
export type DemosLaneName = (typeof DEMOS_LANE_NAMES)[number];

export interface DemosLaneContext {
  name: DemosLaneName;
  routes: readonly string[];
}

/**
 * Fail before Playwright starts unless the canonical runner
 * (`scripts/run-demos-browser.mjs`) supplied one demo name and the route list
 * it verified against that demo's static artifact.
 */
export function requireDemosLaneContext(environment: NodeJS.ProcessEnv): DemosLaneContext {
  const fail = (): never => {
    throw new Error("Use test:browser:demos: an explicit demo name and its verified route list are required.");
  };
  const name = environment.DEMOS_LANE_NAME;
  if (!name || !(DEMOS_LANE_NAMES as readonly string[]).includes(name)) return fail();
  let routes: unknown;
  try { routes = JSON.parse(environment.DEMOS_LANE_ROUTES ?? ""); }
  catch { return fail(); }
  if (!Array.isArray(routes) || routes.length === 0 || routes.some((route) => typeof route !== "string" || !route.startsWith("/"))) return fail();
  return { name: name as DemosLaneName, routes: routes as string[] };
}

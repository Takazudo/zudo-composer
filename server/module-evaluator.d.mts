export type ComposerModuleEvaluator = (modulePath: string) => Promise<Record<string, unknown>>;

/** Root at the host for its config/pack, or at APP_ROOT for tool-owned source. */
export function createModuleEvaluator(root: string, options?: { jsxImportSource?: string }): ComposerModuleEvaluator;

/** One of this package's own modules, by its APP_ROOT-relative path, evaluated once per process. */
export function loadToolModule(modulePath: string): Promise<Record<string, unknown>>;

import { realpathSync, statSync, type BigIntStats } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileSignature, fileValue, isSettled } from "./file-values";

/**
 * The paths that decide what Vite's resolver answers, each with what stood
 * there before the resolver looked. A path with nothing there counts too: a
 * file added later can win over the one found today.
 */
export class ResolutionPaths {
  private readonly found = new Map<string, BigIntStats | undefined>();
  private readonly looked = new Set<string>();
  private readonly startedAt = Date.now();
  private repeatable = true;

  constructor(private readonly root: string) {}

  /** Links are followed. A directory changes whenever one of its entries is added, removed or renamed. */
  add(path: string): BigIntStats | undefined {
    if (this.found.has(path)) return this.found.get(path);
    const stats = statsOf(path);
    this.found.set(path, stats);
    if (stats && !isSettled(stats, this.startedAt)) this.repeatable = false;
    return stats;
  }

  /** False too when one of them had changed so recently that another change could go unseen. */
  unchanged(): boolean {
    if (!this.repeatable) return false;
    for (const [path, before] of this.found) {
      const stats = statsOf(path);
      if ((stats && fileSignature(stats)) !== (before && fileSignature(before))) return false;
    }
    return true;
  }

  /** Everything a specifier can mean in this directory. `relativeFirst` is how a stylesheet reads a bare one. */
  async addSpecifier(specifier: string, directory: string, relativeFirst = false): Promise<void> {
    const key = `${relativeFirst} ${specifier}\0${directory}`;
    if (this.looked.has(key)) return;
    this.looked.add(key);
    if (isAbsolute(specifier)) {
      await this.addTarget(specifier);
      await this.addTarget(join(this.root, specifier));
      return;
    }
    const relative = specifier.startsWith(".");
    if (relative || relativeFirst) await this.addTarget(resolve(directory, specifier));
    if (relative) return;
    await this.addPackage(specifier, directory);
    // A deduped package is looked up from the root instead.
    await this.addPackage(specifier, this.root);
  }

  /** The manifest, with the files its entry fields name. */
  async addManifest(directory: string): Promise<void> {
    const path = join(directory, "package.json");
    if (this.found.has(path) || !this.add(path)?.isFile()) return;
    for (const target of await fileValue(realpathSync.native(path), "entry-targets", entryTargets)) {
      this.add(dirname(join(directory, target)));
      this.add(join(directory, target));
    }
  }

  /** A path names a file, a file without its extension, or a directory with a manifest or an index. */
  private async addTarget(path: string): Promise<void> {
    this.add(dirname(path));
    if (this.add(path)?.isDirectory()) await this.addManifest(path);
  }

  private async addPackage(specifier: string, from: string): Promise<void> {
    const segments = specifier.split("/");
    const name = segments.slice(0, specifier.startsWith("@") ? 2 : 1);
    for (let directory = from; ; directory = dirname(directory)) {
      // A package can also import itself, or a `#name`, through its own manifest.
      await this.addManifest(directory);
      const modules = join(directory, "node_modules");
      if (this.add(modules) && (name.length === 1 || this.add(join(modules, name[0]!)))) {
        const installed = join(modules, ...name);
        if (this.add(installed)) {
          await this.addManifest(installed);
          if (segments.length > name.length) await this.addTarget(join(modules, specifier));
        }
      }
      if (dirname(directory) === directory) return;
    }
  }
}

function statsOf(path: string): BigIntStats | undefined {
  try {
    return statSync(path, { bigint: true, throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** The resolver tries these files first and goes on to the index when one is missing. */
function entryTargets(bytes: Buffer): string[] {
  let manifest: Record<string, unknown>;
  try {
    manifest = Object(JSON.parse(bytes.toString("utf8"))) as Record<string, unknown>;
  } catch {
    return [];
  }
  return ["module", "jsnext:main", "jsnext", "main", "style"].map((field) => manifest[field]).filter((value) => typeof value === "string");
}

/** Serve the local adapter until the input stream closes. */
export declare function runStdio(proc: Pick<NodeJS.Process, "cwd" | "stdin" | "stdout">): Promise<void>;

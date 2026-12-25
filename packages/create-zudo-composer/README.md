# create-zudo-composer

Creates a new project through the matching installed Composer CLI. Existing projects must upgrade their runtime dependency in place. This command never upgrades an existing directory.

## Preview from local archives

Use Node 26.15.0 and pnpm 12.30.1 (the repository `mise.toml`). These packages are unpublished. From the Composer repository after a frozen install, build the three packages in a fresh temporary directory.

```sh
proof=$(mktemp -d)
pnpm pack --pack-destination "$proof"
pnpm -C packages/component-contract pack --pack-destination "$proof"
pnpm -C packages/create-zudo-composer pack --pack-destination "$proof"
```

Install those archives in a separate disposable launcher with the matching runtime and component-contract overrides. The executable proof in `scripts/packed-generated-host.mjs` prepares the isolated launcher, installs its lockfile and checks both commands. Run it through the generated-host lane from the repository root.

```sh
pnpm smoke:host-install -- --host generated
```

From a configured launcher, pass the two absolute archive paths together. The destination must be absent and its parent must exist.

```sh
./node_modules/.bin/create-zudo-composer ./new-site --name new-site \
  --tool-tarball "$runtime" --contract-tarball "$contract"
```

Preview output excludes temporary dependency overrides, the preview lockfile and node_modules. Supply the same runtime and contract in a disposable copy for testing. The generated site has no dependency on this creator.

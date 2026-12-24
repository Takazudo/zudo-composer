# Hosted-demo pipeline

The scoped hosted exception publishes the documentation site, the four
standalone styleguides, the four static demo sites and the four disposable
per-host editors. It adds no hosted persistence, hosted API, authentication,
host project access or deployment support for installed applications.

- `targets.mjs` is the only registry of targets (Worker, cf mode, domain,
  artifact directory, verifier). The root `cloudflare.config.ts` reads it;
  `deploy.mjs`, `live-check.mjs` and `../check-hosted-demo.mjs` stay generic
  over a target. Do not copy the target list into prose; the README's demo
  links are the one exception, and `targets.test.ts` checks them.
- `delivery-state.mjs` is `"enabled"`: the workflow deploys after a successful
  same-repository `main` CI run and on manual dispatch. Stopping delivery sets
  `"stopped"` and returns `.github/workflows/hosted-demo-deploy.yml` to
  dispatch-only in the same change; `pnpm no-deploy:check` asserts each shape.
- Agents never dispatch the workflow. Outside it, the only allowed cf commands
  are `cf deploy <artifact> --mode <target> --dry-run` and the literal
  `cf deploy --prebuilt --dry-run` for the installed headless fixture.
  Pull-request validation has no Cloudflare secrets, and local OAuth credentials
  are never copied into repository or workflow secrets.
- The workflow accepts only the exact SHA-named artifact of the current `main`
  head, uploads with `cf workers versions create` and activates only the version
  that upload returned. Anything missing or mismatched fails before mutation.
- Plain `cf deploy` is allowed only for a first rollout, when both
  `cf workers deployments list` and `cf workers versions list` report the Worker
  missing. Any other missing-state combination is a partial first deploy and
  fails closed; never bootstrap it with a plain deploy.
- Automatic rollback is allowed only while the exact uploaded version is still
  active, and a successful rollback still leaves the run red.
- The editor browser lane consumes prepared `dist-editor` artifacts on port 4175
  and never rebuilds them.

Owner runbook (retired Workers, partial-deploy recovery, token scopes, manual
rollback, `workflow_dispatch` inputs): [`docs/hosted-demo.md`](../../docs/hosted-demo.md).

# Working on Harbor from a Claude Code cloud session

A cloud session runs on a fresh Ubuntu 24.04 VM that clones this repository from GitHub. It has none of the
machine this project was built on: no Android SDK, no keystore, no `parent.properties`, no local emulator.
This says what that leaves possible, and what has to stay on a real machine.

## The environment

There is a cloud environment named **Harbor** (`env_01HGshfmYUV4xubd932Soxik`). Configure it at
claude.ai/code, in the environment's own dialog — none of it is read from this repository.

**Setup script.** Paste `scripts/cloud-setup.sh` into the "Setup script" box. It installs Deno 2.9.7, which
the image does not carry and which four suites need. It runs once per environment as root, before Claude
starts and before the environment's variables are set; the filesystem is then snapshotted and reused. A
script much over five minutes is not cached, so every session would pay for it — which is why the script
installs tools only, and leaves `npm ci` to the session.

**Network access.** The default, "Limited" with package managers allowed, reaches npm, apt, Maven and
Gradle. The Deno download may not be covered; if the setup log says so, add `deno.land`, `dl.deno.land` and
`*.githubusercontent.com` to the environment's allowed domains and let it rebuild.

**Environment variables.** Harbor needs none, and should be given none. Anyone who uses the environment can
read them, so they are not a place for the pairing pepper, the VAPID private key, the FCM service account,
the Play service account key or the upload keystore. Nothing in a cloud session needs any of those: the
suites that would use them run against fixtures.

## What works

- The web app: `npm ci` then `npm test` (63 tests), `npm run build`, and the dev server with a preview. None
  of it needs a local `.env`: the deployed build takes `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from
  the Vercel project. The public VAPID key is not a build variable at all — the browser fetches it from
  `harbor-web/vapid-public-key` at runtime, so it cannot drift from the key the backend signs pushes with.
  Setting `VITE_VAPID_PUBLIC_KEY` overrides that fetch and pins a copy; leave it empty.
- The Deno suites: `tests/release` (3), `tests/play-reviews` (13) and `tests/functions` (204), plus
  `scripts/check-environment-mapping.ts`. The functions suite is worth running in a cloud session precisely
  because it cannot finish on the Windows machine this was built on, where Deno's npm cache lives under a
  sandboxed `AppData\Local\Packages\Claude_*` path and the run stops at "Loading unprepared module" after
  58 tests — leaving 146 of them unrun anywhere but CI and a cloud session.
- Migrations, documentation, review of the Android and function sources, and anything git — branches,
  commits, pull requests. `gh api` works; `gh pr` and `gh issue` do not, because the GitHub proxy rejects
  GraphQL.
- Supabase and Vercel through their connectors. The Supabase connector reaches both backends
  (`bfvybxkjxilntjgndsrm` development, `dyczvldzlimhzglaxusv` production); the Vercel connector reaches the
  `harbor` project. Both are Claude-side connectors rather than anything in this repository, so check they
  are enabled for the session before relying on them.

## What does not

- **A release bundle.** It needs the Android SDK, `parent-production.properties`, the production
  `google-services.json` and the upload keystore. The keystore must never reach a cloud environment, so
  `bundleRelease` stays on a machine that holds it.
- **The Android unit tests**, unless the SDK is installed. The setup script can do it — set
  `HARBOR_CLOUD_ANDROID=1` inline in the script, not in the environment's variables, since those are read
  after it runs. Usually not worth it: CI runs the full 553-test suite with the fixture on every push.
- **The emulator and on-device tests.** Nothing in a cloud VM replaces a phone or an AVD.
- **A local Supabase stack.** The VM has no Docker daemon — the `docker` binary is present but
  `/var/run/docker.sock` is not — and no `supabase` CLI, so `supabase start`, `db lint`, `test db` and the
  suites that reach Postgres on `127.0.0.1:54322` (`tests/integration/`, `tests/end-to-end/`) stay in
  GitHub Actions. Nothing here needs a database on the VM: a cloud session reaches both backends through
  the Supabase connector, so this is not a gap to close.
- **The Play review watcher.** It is a Windows scheduled task reading a key from the profile root of one
  machine; see `tools/play-reviews/README.md`. Moving it to a cloud scheduled task would mean storing that
  key as a network secret on the environment, which has not been done.
- **`.claude/launch.json`** is deliberately not committed: it holds absolute Windows paths into a local
  scratchpad and would only mislead a cloud session. A cloud session that wants a preview should write its
  own.

## Keeping both sides honest

A cloud session and a local one can both hold this branch. They do not see each other's commits until one
pushes and the other pulls, and neither sees the other's uncommitted work at all. Before handing work over
in either direction, push; `git log --oneline origin/<branch>..HEAD` should be empty.

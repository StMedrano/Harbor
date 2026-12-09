# Harbor

Parental controls for a child's Android phone — location, screen time, app limits and concern alerts —
managed from a parent's phone or the web. One Android app (`dev.stmedrano.harbor.parent`) installs on both
the parent's and the child's phone; a Vite web app gives parents the same picture in a browser; Supabase
holds the data and runs the edge functions.

## Layout

| Path | What it is |
|---|---|
| `apps/parent-android/` | The Android app (Kotlin, Compose). The child's side and the parent's side are one app. |
| `web/harbor-family/` | The parent web app (Vite, static). Reaches the backend through the `harbor-web` edge function. |
| `supabase/migrations/` | 38 migrations. The schema is the contract; the apps hold no DDL. |
| `supabase/functions/` | 44 edge functions. `_shared/` is imported by nearly all of them. |
| `tools/play-reviews/` | Reads Google Play reviews and keeps an archive. See its README. |
| `docs/runbooks/` | How each piece is verified and operated. |
| `docs/play-store/README.md` | Getting onto Google Play: what is done, what is owner-only, what could get it refused. |

## Two backends, decided by build type

`environment-mapping.md` pairs each environment with its backend, and the Android build enforces the pairing
rather than trusting the file (`apps/parent-android/app/build.gradle.kts`):

- A **release** build reads `parent-production.properties` and `app/src/release/google-services.json`, and
  refuses any backend but production (`dyczvldzlimhzglaxusv`).
- A **debug** build reads `parent.properties` and refuses production. Development is `bfvybxkjxilntjgndsrm`.
- A build that names neither build type produces no release at all, so `gradlew build` cannot quietly ship a
  release pointed at development.

Neither properties file nor either `google-services.json` is in the repository. A build without them fails
immediately and says which one is missing — that is the intended behaviour, not a broken checkout.

Production holds the full schema but **no edge functions and no secrets yet**; `docs/play-store/README.md`
has the remaining steps.

## Running the suites

```sh
cd web/harbor-family && npm ci && npm test     # 63 tests
```

```sh
deno test --frozen tests/release
```

```sh
deno test --frozen --allow-read --allow-env tests/play-reviews
```

```sh
deno test --frozen --allow-env=ECE_KEYLOG,SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY tests/functions
```

That last one has 204 tests. **On this Windows machine only** it stops after 58 of them with "Loading
unprepared module" for `@supabase/supabase-js` — Deno's npm cache sits under a sandboxed
`AppData\Local\Packages\Claude_*` path there, so 146 of the 204 never run. CI and a Linux cloud session
run the whole suite clean.

The Android unit tests need the CI fixture flag, which points the build at a fake backend
(`config/ci-fixture.properties`). Without it, five test classes fail against the real development URL and
look like real breakage:

```sh
cd apps/parent-android && ./gradlew -PparentCiFixture=true --no-daemon testDebugUnitTest
```

553 tests, around six minutes cold. `lintDebug` reports one error locally that CI never sees: an unescaped
Windows path in `local.properties`, which is gitignored and absent in CI.

GitHub Actions runs all of this on every push, so a change can be pushed and checked there rather than
building the Android app locally.

## Never in the repository, and never in a cloud environment

The upload keystore, the Play service account key, the Supabase function secrets (pairing pepper, VAPID
private key, FCM service account) and both `google-services.json` files. Cloud environment variables are
readable by anyone who uses the environment, so they are not a place for any of these.

## Conventions

- Migrations are append-only and named by the Supabase CLI. Fix forward; never edit an applied migration.
- Comments explain why, not what. The repository's prose voice is plain and specific — match it.
- Retention is a `private.harbor_purge_*()` function on a `cron.schedule` at about 3 AM UTC, one per feature.
- `docs/runbooks/cloud-sessions.md` says what a Claude Code cloud session can and cannot do here.
- `docs/runbooks/new-machine.md` lists the six files that live outside version control, and which one of
  them cannot be regenerated.

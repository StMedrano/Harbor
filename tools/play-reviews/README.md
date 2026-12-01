# Reading Google Play reviews

What people write about Harbor Family on Play, fetched, kept, and turned into a list of changes worth making.

## Why it has to run on a schedule

Play's Reply to Reviews API is not an archive. It returns **only reviews a user wrote or edited in the last seven
days**, and **only reviews that have text** — a bare star rating never appears in it. Nothing polling for eight days
means those reviews are gone from the API for good; the only way back is the CSV export in Play Console under
Ratings and reviews. So `play-reviews.ts` keeps its own archive, and the daily run is the part that matters.

Two more limits worth knowing:

- **Production only.** Reviews from a closed or internal test track are not in this API. Until Harbor has a
  production release the endpoint answers 404, and the tool says so rather than pretending there are no reviews.
- **Quota.** 200 reads an hour. Once a day uses one.

## One-time setup

Four steps, all yours — they involve credentials, which this tool never creates and never stores in the repository.

1. **Enable the API.** In the Google Cloud console, pick the project you want to own this access (the Firebase
   project is fine) and enable **Google Play Android Developer API**.
2. **Make a service account** in that project. No roles needed in Cloud. Create a **JSON key** for it and save the
   file as `%USERPROFILE%\Harbor\play-service-account.json`. Keep it out of the repository and out of any folder
   that syncs to a cloud drive.
3. **Invite it in Play Console.** Users and permissions → Invite new user → the service account's email
   (`something@your-project.iam.gserviceaccount.com`). Give it **Reply to reviews** on the Harbor Family app, and
   nothing else. Account-level permissions are not needed, and read-only is the point.
4. **Check it.** From the repository root:

   ```sh
   deno run --frozen --allow-env --allow-read --allow-write --allow-net=oauth2.googleapis.com,androidpublisher.googleapis.com tools/play-reviews/play-reviews.ts
   ```

   Before the app has a production release this fails with a 404 and an explanation, which is the correct answer.
   After it does, it prints the digest and writes the archive.

`HARBOR_PLAY_SERVICE_ACCOUNT` overrides the key path, `HARBOR_PLAY_REVIEWS_ARCHIVE` the archive, and
`HARBOR_DATA_DIR` the folder all three live under.

## The daily run

A Windows scheduled task named **Harbor Play reviews** runs it at 07:43 each day. It fetches, folds new reviews
into the archive, rewrites `digest.md`, and appends a line to `daily.log`. While step 2 above is undone it writes
a line saying so and exits cleanly, so it makes no noise before there is anything to read.

The task runs `deno run … play-reviews.ts --scheduled` directly, with no shell in between. To re-create it:

```powershell
$deno = (Get-Command deno).Source
$args = 'run --frozen --allow-env --allow-read --allow-write --allow-net=oauth2.googleapis.com,androidpublisher.googleapis.com tools\play-reviews\play-reviews.ts --scheduled'
$action = New-ScheduledTaskAction -Execute $deno -Argument $args -WorkingDirectory "C:\Users\medra\Downloads\Harbor"
Register-ScheduledTask -TaskName "Harbor Play reviews" -Action $action -Trigger (New-ScheduledTaskTrigger -Daily -At 7:43am) -Force
```

It is registered to run only while you are logged on. A missed day costs nothing; seven missed days lose reviews.

Everything it keeps lives in `%USERPROFILE%\Harbor\play-reviews\`:

| File | What it is |
|---|---|
| `archive.json` | Every written review ever seen, with when it was first seen |
| `digest.md` | The latest run's digest: new, edited, and standing complaints |
| `daily.log` | One line per run |

That folder is the profile root rather than `%LOCALAPPDATA%` on purpose. A folder under `AppData\Local` picked up a
sandboxed identity on its ACL here, and after that the scheduled task and an interactive shell each wrote their own
file at the same path and neither could see the other's. The profile root is one folder for both.

The archive holds reviewers' display names, which is other people's personal data. That is why it sits outside the
repository, and it should stay out of commits, screenshots and pasted output.

## Turning reviews into changes

The digest is deliberately only evidence — counts, the text, the version and device each review came from, and
which complaints have gone unanswered. It decides nothing. To get the change list, ask Claude in this repository:

> Read the Play review digest and tell me what to change in the app.

What it should come back with, and what makes the difference between a useful list and a restatement of the
reviews:

- **A complaint tied to code**, not a theme. "Bedtime does not lift in the morning" points at the schedule
  window check, so the answer names the file and what looks wrong in it.
- **Separate a bug from a misunderstanding.** Two people confused by where limits live is a wording or layout
  change, not a logic change, and the fix is different.
- **Weight by version.** A complaint against a version already superseded is evidence the fix worked, not a task.
- **Say what is not actionable.** Reviews asking for iPhone support, or for features deliberately left out, belong
  in a short "not doing, and why" list rather than quietly dropped.
- **Never invent volume.** Three reviews are three reviews. Ratings without text are not in this data at all, so
  the mean here is not the store's rating and must not be presented as it.

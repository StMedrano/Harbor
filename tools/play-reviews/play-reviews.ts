/**
 * Reads Google Play reviews for Harbor Family and keeps them.
 *
 * Play's Reply to Reviews API only returns reviews a user wrote or edited in the last seven days, and only ones
 * with text — a bare star rating is never in it. So this is not a report generator run on demand: it has to run
 * often enough to catch each review inside its week, and keep its own archive, or reviews are simply gone. Older
 * history can only come from the Play Console's CSV export.
 *
 * The archive lives outside the repository. It holds reviewer display names, which is other people's personal
 * data, and it has no business in version control.
 *
 * Usage:
 *   deno run --allow-env --allow-read --allow-write --allow-net=oauth2.googleapis.com,androidpublisher.googleapis.com \
 *     tools/play-reviews/play-reviews.ts
 *   deno run --allow-read --allow-write --allow-env tools/play-reviews/play-reviews.ts --fixture <file>   (no network)
 *   deno run --allow-read --allow-env tools/play-reviews/play-reviews.ts --digest-only
 */

export const PACKAGE_NAME = "dev.stmedrano.harbor.parent";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVIEWS_URL = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

/** One review as the archive keeps it: flat, and only what a change decision needs. */
export interface ArchivedReview {
  reviewId: string;
  authorName: string;
  starRating: number;
  text: string;
  /** ISO 8601, from the review's own last-modified time, not when this ran. */
  lastModified: string;
  appVersionName: string | null;
  appVersionCode: number | null;
  device: string | null;
  androidOsVersion: number | null;
  thumbsUp: number;
  /** Whether a developer reply is already attached. */
  replied: boolean;
  /** ISO 8601 of the run that first saw this review. */
  firstSeen: string;
}

export interface Archive {
  package: string;
  /** ISO 8601 of the most recent successful fetch. */
  lastFetchedAt: string | null;
  reviews: ArchivedReview[];
}

export const emptyArchive = (pkg = PACKAGE_NAME): Archive => ({ package: pkg, lastFetchedAt: null, reviews: [] });

// ---------------------------------------------------------------- Play's shapes

interface PlayComment {
  userComment?: {
    text?: string;
    lastModified?: { seconds?: string | number };
    starRating?: number;
    appVersionName?: string;
    appVersionCode?: number;
    device?: string;
    androidOsVersion?: number;
    thumbsUpCount?: number;
  };
  developerComment?: unknown;
}

export interface PlayReview {
  reviewId?: string;
  authorName?: string;
  comments?: PlayComment[];
}

export interface PlayReviewsPage {
  reviews?: PlayReview[];
  tokenPagination?: { nextPageToken?: string };
}

const secondsToIso = (seconds: string | number | undefined): string =>
  new Date(Number(seconds ?? 0) * 1000).toISOString();

/** Flattens one of Play's reviews. Returns null for a review carrying no user comment, which the archive skips. */
export function flatten(review: PlayReview, seenAt: string): ArchivedReview | null {
  const comments = review.comments ?? [];
  const user = comments.find((c) => c.userComment)?.userComment;
  if (!review.reviewId || !user) return null;
  return {
    reviewId: review.reviewId,
    authorName: review.authorName ?? "",
    starRating: user.starRating ?? 0,
    text: (user.text ?? "").trim(),
    lastModified: secondsToIso(user.lastModified?.seconds),
    appVersionName: user.appVersionName ?? null,
    appVersionCode: user.appVersionCode ?? null,
    device: user.device ?? null,
    androidOsVersion: user.androidOsVersion ?? null,
    thumbsUp: user.thumbsUpCount ?? 0,
    replied: comments.some((c) => c.developerComment),
    firstSeen: seenAt,
  };
}

/**
 * Folds a fetch into the archive. A review Play returns again because its author edited it replaces the stored copy
 * but keeps the firstSeen of the original, so "new since last time" stays honest. Returns what changed.
 */
export function merge(
  archive: Archive,
  incoming: ArchivedReview[],
): { archive: Archive; added: ArchivedReview[]; edited: ArchivedReview[] } {
  const byId = new Map(archive.reviews.map((r) => [r.reviewId, r]));
  const added: ArchivedReview[] = [];
  const edited: ArchivedReview[] = [];
  for (const review of incoming) {
    const known = byId.get(review.reviewId);
    if (!known) {
      byId.set(review.reviewId, review);
      added.push(review);
      continue;
    }
    const changed = known.lastModified !== review.lastModified || known.text !== review.text ||
      known.starRating !== review.starRating || known.replied !== review.replied;
    if (!changed) continue;
    const updated = { ...review, firstSeen: known.firstSeen };
    byId.set(review.reviewId, updated);
    edited.push(updated);
  }
  const reviews = [...byId.values()].sort((a, b) => b.lastModified.localeCompare(a.lastModified));
  return { archive: { ...archive, reviews }, added, edited };
}

// ---------------------------------------------------------------- the digest

// Real star glyphs, not asterisks: an asterisk run next to markdown's own ** turns the whole line into emphasis.
const stars = (n: number) => "★".repeat(Math.max(0, Math.min(5, n))) + "☆".repeat(Math.max(0, 5 - Math.min(5, n)));

/**
 * The material a change decision is made from, as markdown. It deliberately does not decide anything: it groups
 * what arrived so the low ratings, the versions they are on and the repeated words are visible at a glance.
 */
export function digest(archive: Archive, added: ArchivedReview[], edited: ArchivedReview[]): string {
  const all = archive.reviews;
  const lines: string[] = [];
  const counts = [1, 2, 3, 4, 5].map((star) => all.filter((r) => r.starRating === star).length);
  const rated = counts.reduce((sum, n) => sum + n, 0);
  const mean = rated === 0 ? 0 : counts.reduce((sum, n, i) => sum + n * (i + 1), 0) / rated;

  lines.push("# Google Play reviews for Harbor Family");
  lines.push("");
  lines.push("Archive holds " + all.length + " written reviews" + (archive.lastFetchedAt ? ", last fetch " + archive.lastFetchedAt : "") + ".");
  lines.push("");
  if (rated > 0) {
    lines.push("Mean of the written ones: " + mean.toFixed(2) + " from " + rated + ".");
    lines.push("");
    lines.push("| Stars | Count |");
    lines.push("|---|---|");
    for (let star = 5; star >= 1; star--) lines.push("| " + stars(star) + " | " + counts[star - 1] + " |");
    lines.push("");
    lines.push("Ratings without text are not in Play's API at all, so this mean is not the store's.");
    lines.push("");
  }

  const show = (title: string, rows: ArchivedReview[]) => {
    lines.push("## " + title + " (" + rows.length + ")");
    lines.push("");
    if (rows.length === 0) {
      lines.push("None.");
      lines.push("");
      return;
    }
    for (const r of [...rows].sort((a, b) => a.starRating - b.starRating)) {
      const where = [r.appVersionName ?? "version unknown", r.device ?? "device unknown"].join(", ");
      lines.push("- **" + stars(r.starRating) + " " + r.starRating + "/5** — " + where + " — " + r.lastModified.slice(0, 10) +
        (r.replied ? " — already replied" : ""));
      lines.push("  > " + (r.text.length === 0 ? "(no text)" : r.text.replaceAll("\n", " ")));
    }
    lines.push("");
  };

  show("New since the last run", added);
  show("Edited since the last run", edited);

  const unanswered = all.filter((r) => !r.replied && r.starRating <= 3);
  show("Standing complaints, three stars or fewer, no reply", unanswered);

  const byVersion = new Map<string, number[]>();
  for (const r of all) {
    const key = r.appVersionName ?? "unknown";
    byVersion.set(key, [...(byVersion.get(key) ?? []), r.starRating]);
  }
  if (byVersion.size > 0) {
    lines.push("## By app version");
    lines.push("");
    lines.push("| Version | Written reviews | Mean |");
    lines.push("|---|---|---|");
    for (const [version, ratings] of [...byVersion.entries()].sort()) {
      const avg = ratings.reduce((a, b) => a + b, 0) / ratings.length;
      lines.push("| " + version + " | " + ratings.length + " | " + avg.toFixed(2) + " |");
    }
    lines.push("");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- credentials and network

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

const pemToPkcs8 = (pem: string): Uint8Array => {
  const body = pem.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
};

const b64url = (bytes: Uint8Array | string): string => {
  const raw = typeof bytes === "string" ? bytes : String.fromCharCode(...bytes);
  return btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

/** Signs the assertion Google's token endpoint wants. The key never leaves this process. */
export async function signAssertion(account: ServiceAccount, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: account.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(account.private_key).buffer as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(header + "." + claims),
  );
  return header + "." + claims + "." + b64url(new Uint8Array(signature));
}

async function accessToken(account: ServiceAccount): Promise<string> {
  const assertion = await signAssertion(account);
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error("Google refused the service account: " + (body.error_description ?? body.error ?? response.status));
  }
  return body.access_token;
}

async function fetchAllReviews(token: string, pkg: string): Promise<PlayReview[]> {
  const reviews: PlayReview[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(REVIEWS_URL + "/" + pkg + "/reviews");
    url.searchParams.set("maxResults", "100");
    if (pageToken) url.searchParams.set("token", pageToken);
    const response = await fetch(url, { headers: { authorization: "Bearer " + token } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = body?.error?.message ?? String(response.status);
      if (response.status === 404) {
        throw new Error(
          "Play has no reviews endpoint for " + pkg + " yet. Until the app has a production release there is " +
            "nothing to read: " + message,
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          "Play refused the service account for " + pkg + ". Invite it in Play Console under Users and " +
            "permissions and give it access to replies to reviews: " + message,
        );
      }
      throw new Error("Play returned " + response.status + ": " + message);
    }
    const page = body as PlayReviewsPage;
    reviews.push(...(page.reviews ?? []));
    pageToken = page.tokenPagination?.nextPageToken;
  } while (pageToken);
  return reviews;
}

// ---------------------------------------------------------------- paths and entry

type Env = { get(key: string): string | undefined };

/**
 * Everything this tool keeps lives here, outside the repository: the archive, the digest and the run log.
 *
 * Deliberately the profile root rather than %LOCALAPPDATA%. A folder under AppData\Local can end up with a
 * sandboxed identity on its ACL, after which the scheduled task and an interactive tool write two different
 * files at one path and neither sees the other's. The profile root is the same folder for both.
 */
export function dataDir(env: Env): string {
  const base = env.get("HARBOR_DATA_DIR") ?? env.get("USERPROFILE") ?? env.get("HOME") ?? ".";
  // One separator throughout, so a path printed to the log or the digest reads as a path rather than a mix.
  return base.replaceAll("\\", "/") + "/Harbor";
}

export function archivePath(env: Env): string {
  return env.get("HARBOR_PLAY_REVIEWS_ARCHIVE") ?? dataDir(env) + "/play-reviews/archive.json";
}

export function serviceAccountPath(env: Env): string {
  return env.get("HARBOR_PLAY_SERVICE_ACCOUNT") ?? dataDir(env) + "/play-service-account.json";
}

async function readArchive(path: string): Promise<Archive> {
  try {
    const parsed = JSON.parse(await Deno.readTextFile(path)) as Archive;
    return { ...emptyArchive(), ...parsed, reviews: parsed.reviews ?? [] };
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return emptyArchive();
    throw error;
  }
}

async function writeArchive(path: string, archive: Archive): Promise<void> {
  const dir = path.replace(/[/\\][^/\\]*$/, "");
  if (dir && dir !== path) await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(path, JSON.stringify(archive, null, 2) + "\n");
}

interface RunResult {
  report: string;
  added: number;
  edited: number;
  archive: string;
}

/** One pass: read the archive, fetch (or read a fixture), fold, persist, and render the digest. */
async function runOnce(
  source: { fixture: string | null; digestOnly: boolean },
  write: boolean,
): Promise<RunResult> {
  const path = archivePath(Deno.env);
  const archive = await readArchive(path);
  const seenAt = new Date().toISOString();

  let raw: PlayReview[] | null = null;
  if (source.digestOnly) {
    raw = null;
  } else if (source.fixture) {
    raw = (JSON.parse(await Deno.readTextFile(source.fixture)) as PlayReviewsPage).reviews ?? [];
  } else {
    const account = JSON.parse(await Deno.readTextFile(serviceAccountPath(Deno.env))) as ServiceAccount;
    raw = await fetchAllReviews(await accessToken(account), PACKAGE_NAME);
  }

  let added: ArchivedReview[] = [];
  let edited: ArchivedReview[] = [];
  let next = archive;
  if (raw !== null) {
    const incoming = raw.map((review) => flatten(review, seenAt)).filter((r): r is ArchivedReview => r !== null);
    const folded = merge(archive, incoming);
    next = { ...folded.archive, lastFetchedAt: seenAt };
    added = folded.added;
    edited = folded.edited;
    if (write) await writeArchive(path, next);
  }
  return { report: digest(next, added, edited), added: added.length, edited: edited.length, archive: path };
}

/**
 * What Windows Task Scheduler runs. It is the part that must not fail noisily: before the service account key
 * exists there is nothing to read, so it records that and succeeds. Everything it does ends up in daily.log.
 */
async function runScheduled(): Promise<number> {
  const dir = dataDir(Deno.env) + "/play-reviews";
  await Deno.mkdir(dir, { recursive: true });
  const log = async (line: string) => {
    await Deno.writeTextFile(dir + "/daily.log", new Date().toISOString() + " " + line + "\n", { append: true });
  };

  const key = serviceAccountPath(Deno.env);
  try {
    await Deno.stat(key);
  } catch {
    await log("not configured yet: no key at " + key + ", see tools/play-reviews/README.md");
    return 0;
  }

  try {
    const result = await runOnce({ fixture: null, digestOnly: false }, true);
    await Deno.writeTextFile(dir + "/digest.md", result.report + "\n");
    await log("ok: " + result.added + " new, " + result.edited + " edited");
    return 0;
  } catch (error) {
    await log("failed: " + (error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

if (import.meta.main) {
  const args = Deno.args;
  const flag = (name: string) => {
    const at = args.indexOf(name);
    return at === -1 ? null : args[at + 1] ?? null;
  };

  if (args.includes("--scheduled")) {
    Deno.exit(await runScheduled());
  }

  const result = await runOnce(
    { fixture: flag("--fixture"), digestOnly: args.includes("--digest-only") },
    !args.includes("--no-write"),
  );
  const out = flag("--out");
  if (out) {
    await Deno.writeTextFile(out, result.report + "\n");
    console.error(
      "Wrote " + out + " (" + result.added + " new, " + result.edited + " edited, archive " + result.archive + ")",
    );
  } else {
    console.log(result.report);
  }
}

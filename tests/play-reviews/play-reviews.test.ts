import { assertEquals, assertMatch, assertStringIncludes } from "jsr:@std/assert@1";
import {
  type ArchivedReview,
  archivePath,
  digest,
  emptyArchive,
  flatten,
  merge,
  type PlayReview,
  serviceAccountPath,
  signAssertion,
} from "../../tools/play-reviews/play-reviews.ts";

const SEEN = "2026-12-01T12:00:00.000Z";

const playReview = (over: Partial<{
  reviewId: string;
  authorName: string;
  text: string;
  starRating: number;
  seconds: number;
  appVersionName: string;
  replied: boolean;
}> = {}): PlayReview => ({
  reviewId: over.reviewId ?? "r1",
  authorName: over.authorName ?? "A Parent",
  comments: [
    {
      userComment: {
        text: over.text ?? "Bedtime never turns off in the morning.",
        starRating: over.starRating ?? 2,
        lastModified: { seconds: over.seconds ?? 1796000000 },
        appVersionName: over.appVersionName ?? "1.0.0",
        device: "pixel8",
        androidOsVersion: 36,
        thumbsUpCount: 3,
      },
    },
    ...(over.replied ? [{ developerComment: { text: "Thanks" } }] : []),
  ],
});

Deno.test("a review is flattened to what a change decision needs", () => {
  const flat = flatten(playReview(), SEEN)!;
  assertEquals(flat.reviewId, "r1");
  assertEquals(flat.starRating, 2);
  assertEquals(flat.appVersionName, "1.0.0");
  assertEquals(flat.device, "pixel8");
  assertEquals(flat.replied, false);
  assertEquals(flat.firstSeen, SEEN);
  // The instant comes from the review's own last-modified time, never from when the fetch ran.
  assertEquals(flat.lastModified, new Date(1796000000 * 1000).toISOString());
});

Deno.test("an existing developer reply is recognised", () => {
  assertEquals(flatten(playReview({ replied: true }), SEEN)!.replied, true);
});

Deno.test("a review with no user comment is skipped rather than archived empty", () => {
  assertEquals(flatten({ reviewId: "r9", comments: [{ developerComment: {} }] }, SEEN), null);
  assertEquals(flatten({ comments: [] }, SEEN), null);
});

Deno.test("a first fetch reports every review as new", () => {
  const incoming = [flatten(playReview(), SEEN)!, flatten(playReview({ reviewId: "r2" }), SEEN)!];
  const folded = merge(emptyArchive(), incoming);
  assertEquals(folded.added.length, 2);
  assertEquals(folded.edited.length, 0);
  assertEquals(folded.archive.reviews.length, 2);
});

Deno.test("the same review returned again is neither new nor edited", () => {
  const first = merge(emptyArchive(), [flatten(playReview(), SEEN)!]);
  const second = merge(first.archive, [flatten(playReview(), "2026-12-02T12:00:00.000Z")!]);
  assertEquals(second.added.length, 0);
  assertEquals(second.edited.length, 0);
  assertEquals(second.archive.reviews.length, 1);
});

Deno.test("an edited review replaces the stored copy but keeps when it was first seen", () => {
  const first = merge(emptyArchive(), [flatten(playReview(), SEEN)!]);
  const later = flatten(
    playReview({ text: "Fixed in 1.0.1, thank you", starRating: 5, seconds: 1796900000 }),
    "2026-12-05T12:00:00.000Z",
  )!;
  const second = merge(first.archive, [later]);
  assertEquals(second.added.length, 0);
  assertEquals(second.edited.length, 1);
  assertEquals(second.archive.reviews.length, 1);
  assertEquals(second.archive.reviews[0].starRating, 5);
  assertEquals(second.archive.reviews[0].firstSeen, SEEN, "firstSeen must survive an edit");
});

Deno.test("a developer reply arriving later counts as an edit", () => {
  const first = merge(emptyArchive(), [flatten(playReview(), SEEN)!]);
  const second = merge(first.archive, [flatten(playReview({ replied: true }), SEEN)!]);
  assertEquals(second.edited.length, 1);
  assertEquals(second.archive.reviews[0].replied, true);
});

Deno.test("the archive is kept newest first", () => {
  const older = flatten(playReview({ reviewId: "old", seconds: 1790000000 }), SEEN)!;
  const newer = flatten(playReview({ reviewId: "new", seconds: 1796000000 }), SEEN)!;
  const folded = merge(emptyArchive(), [older, newer]);
  assertEquals(folded.archive.reviews.map((r) => r.reviewId), ["new", "old"]);
});

Deno.test("the digest shows the spread, the new arrivals and the unanswered complaints", () => {
  const rows: ArchivedReview[] = [
    flatten(playReview({ reviewId: "a", starRating: 1, text: "Location stopped updating" }), SEEN)!,
    flatten(playReview({ reviewId: "b", starRating: 5, text: "Works well", replied: true }), SEEN)!,
    flatten(playReview({ reviewId: "c", starRating: 3, text: "Limits are confusing", appVersionName: "1.0.1" }), SEEN)!,
  ];
  const folded = merge(emptyArchive(), rows);
  const report = digest({ ...folded.archive, lastFetchedAt: SEEN }, folded.added, []);

  assertStringIncludes(report, "Archive holds 3 written reviews");
  assertStringIncludes(report, "New since the last run (3)");
  assertStringIncludes(report, "Location stopped updating");
  // A five-star with a reply is not a standing complaint; the one and the three are.
  assertStringIncludes(report, "Standing complaints, three stars or fewer, no reply (2)");
  assertStringIncludes(report, "| 1.0.1 | 1 |");
  // The mean must never be passed off as the store's own.
  assertStringIncludes(report, "not the store's");
});

Deno.test("a digest of nothing says so rather than inventing a total", () => {
  const report = digest(emptyArchive(), [], []);
  assertStringIncludes(report, "Archive holds 0 written reviews");
  assertStringIncludes(report, "None.");
});

Deno.test("the archive path prefers an explicit setting over a guessed one", () => {
  const explicit = new Map([["HARBOR_PLAY_REVIEWS_ARCHIVE", "D:/elsewhere/archive.json"]]);
  assertEquals(archivePath({ get: (k) => explicit.get(k) }), "D:/elsewhere/archive.json");

  const windows = new Map([["USERPROFILE", "C:\\Users\\someone"]]);
  assertEquals(
    archivePath({ get: (k) => windows.get(k) }),
    "C:/Users/someone/Harbor/play-reviews/archive.json",
    "one separator, and the profile root rather than AppData, which a sandboxed ACL can split in two",
  );
});

Deno.test("the service account is looked for beside the archive unless it is named", () => {
  const windows = new Map([["USERPROFILE", "C:\\Users\\someone"]]);
  assertEquals(serviceAccountPath({ get: (k) => windows.get(k) }), "C:/Users/someone/Harbor/play-service-account.json");

  const named = new Map([["HARBOR_PLAY_SERVICE_ACCOUNT", "E:/keys/play.json"]]);
  assertEquals(serviceAccountPath({ get: (k) => named.get(k) }), "E:/keys/play.json");
});

Deno.test("the token assertion is a real RS256 JWT that verifies against the key", async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pem = "-----BEGIN PRIVATE KEY-----\n" + btoa(String.fromCharCode(...pkcs8)).replace(/(.{64})/g, "$1\n") +
    "\n-----END PRIVATE KEY-----\n";

  const jwt = await signAssertion({ client_email: "reader@harbor.iam.gserviceaccount.com", private_key: pem }, 1796000000);
  const [header, claims, signature] = jwt.split(".");
  assertMatch(jwt, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

  const unb64 = (s: string) => atob(s.replaceAll("-", "+").replaceAll("_", "/"));
  assertEquals(JSON.parse(unb64(header)), { alg: "RS256", typ: "JWT" });
  const payload = JSON.parse(unb64(claims));
  assertEquals(payload.iss, "reader@harbor.iam.gserviceaccount.com");
  assertEquals(payload.aud, "https://oauth2.googleapis.com/token");
  assertEquals(payload.scope, "https://www.googleapis.com/auth/androidpublisher");
  assertEquals(payload.exp - payload.iat, 3600);

  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    pair.publicKey,
    Uint8Array.from(unb64(signature), (ch) => ch.charCodeAt(0)),
    new TextEncoder().encode(header + "." + claims),
  );
  assertEquals(verified, true, "Google would reject an assertion this test could not verify");
});

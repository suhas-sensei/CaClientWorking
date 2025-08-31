/* Ultra-fast active job watcher (no cache)
 * Usage:
 *   npx ts-node src/watchers/activeJobsWatcher.ts --country=CA --intervalMs=250 --out=out
 * Notes:
 *   - Reads users from Prisma (uses their sessionToken to build headers).
 *   - Filters to postings with scheduleCount > 0.
 *   - Writes both JSON and TXT every time NEW active jobIds are seen.
 */

import { PrismaClient } from "@prisma/client";
import { getJobsFromCA } from "../utils/getJobs/getCanadaJobs";
import { getJobsFromUS } from "../utils/getJobs/getUsJob";
import { generateHeaderWithAuthToken, url } from "../consts";
import { saveArtifacts } from "../utils/fileSink";

const prisma = new PrismaClient();

type Args = { country: "CA" | "US"; intervalMs: number; out: string; location?: string };
function parseArgs(): Args {
  const argv = Object.fromEntries(process.argv.slice(2).map(s => {
    const [k, v] = s.replace(/^--/, "").split("=");
    return [k, v ?? "1"];
  }));
  return {
    country: (argv.country?.toUpperCase() === "US" ? "US" : "CA"),
    intervalMs: Math.max(50, Number(argv.intervalMs ?? 250)),
    out: argv.out ?? "out",
    location: argv.location // optional: restrict to single location (exact match)
  };
}

interface DbUser {
  id: string;
  name: string;
  email: string;
  location: string;
  sessionToken?: string | null;
  accessToken?: string | null;
  bbCandidateId?: string | null;
  headers?: Record<string,string>;
}

const seenByLoc = new Map<string, Set<string>>();

async function loadUsers(): Promise<DbUser[]> {
  const users = await prisma.user.findMany();
  return users.map((u: any) => ({
    ...u,
    headers: u.sessionToken ? generateHeaderWithAuthToken(u.sessionToken) : undefined
  }));
}

function pickNewActives(locKey: string, cards: any[], restrictLoc?: string) {
  const bucket = seenByLoc.get(locKey) ?? new Set<string>();
  if (!seenByLoc.has(locKey)) seenByLoc.set(locKey, bucket);

  const nowActive: any[] = [];
  for (const c of cards) {
    // Only consider postings that are actually "active" for candidates (>=1 schedule)
    if ((c?.scheduleCount ?? 0) <= 0) continue;

    // If user/location filter is set, match exact locationName
    if (restrictLoc && c?.locationName !== restrictLoc) continue;

    if (!bucket.has(c.jobId)) {
      bucket.add(c.jobId);
      nowActive.push(c);
    }
  }
  return nowActive;
}

async function pollOnce(args: Args, users: DbUser[]) {
  const started = performance.now();

  // Fire all user requests concurrently
  const results = await Promise.all(users.map(async (u) => {
    if (!u.headers) return [];
    try {
      const res = args.country === "US"
        ? await getJobsFromUS({ url, headers: u.headers })
        : await getJobsFromCA({ url, headers: u.headers });

      const cards = res?.data?.searchJobCardsByLocation?.jobCards ?? [];
      const locKey = u.location || "Any";
      return pickNewActives(locKey, cards, /*restrictLoc*/ u.location === "Any" ? args.location : u.location);
    } catch {
      return [];
    }
  }));

  const newlyActive = results.flat();
  if (newlyActive.length > 0) {
    const { jsonPath, txtPath } = saveArtifacts(args.out, "active-jobs", newlyActive);
    const ms = Math.round(performance.now() - started);
    console.log(`🟢 NEW ${newlyActive.length} active job(s) in ${ms}ms → ${jsonPath} | ${txtPath}`);
  }
}

async function main() {
  const args = parseArgs();
  const users = await loadUsers();

  console.log(
    `Fast watcher: users=${users.length}, country=${args.country}, interval=${args.intervalMs}ms, out="${args.out}"` +
    (args.location ? `, restrictLocation="${args.location}"` : "")
  );

  // Prime once immediately
  await pollOnce(args, users);

  setInterval(() => {
    pollOnce(args, users).catch(e => console.error("poll error:", e?.message || e));
  }, args.intervalMs);
}

main().catch((e) => {
  console.error("fatal:", e?.message || e);
  process.exit(1);
});

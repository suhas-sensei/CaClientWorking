/*
 * CA-only active job watcher.
 * Usage:
 *   npx ts-node src/watchers/activeJobsWatcher.ts --intervalMs=250 --out=out
 * - Reads users from Prisma (uses their sessionToken to build headers).
 * - Filters to postings with scheduleCount > 0.
 * - Writes JSON/TXT for newly seen jobIds AND auto-applies for those new jobs.
 */

import { PrismaClient } from "@prisma/client";
import { getJobsFromCA } from "../utils/getJobs/getCanadaJobs";
import { generateHeaderWithAuthToken, url, createApplicationURL } from "../consts";
import { saveArtifacts } from "../utils/fileSink";
import { getSchedulesForJob } from "../utils/getShift";
import { createApplication } from "../utils/createApplication";

const prisma = new PrismaClient();

type Args = { intervalMs: number; out: string; location?: string };
function parseArgs(): Args {
  const argv = Object.fromEntries(process.argv.slice(2).map(s => {
    const [k, v] = s.replace(/^--/, "").split("=");
    return [k, v ?? "1"];
  }));
  return {
    intervalMs: Math.max(50, Number(argv.intervalMs ?? 250)),
    out: argv.out ?? "out",
    location: argv.location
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
  headers?: Record<string, string>;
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
    if ((c?.scheduleCount ?? 0) <= 0) continue;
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

  const perUser = await Promise.all(users.map(async (u) => {
    if (!u.headers) return { user: u, newCards: [] as any[] };
    try {
      const res = await getJobsFromCA({ url, headers: u.headers });
      const cards = res?.data?.searchJobCardsByLocation?.jobCards ?? [];
      const locKey = u.location || "Any";
      const newCards = pickNewActives(locKey, cards, u.location === "Any" ? args.location : u.location);

      // 🔽 Auto-apply for new jobs for this user
      await Promise.all(
        newCards.map(async (job) => {
          try {
            const schedules = await getSchedulesForJob(job.jobId, u.headers!);
            if (!schedules?.length) return;
            await Promise.all(
              schedules.map((s: any) =>
                createApplication(
                  job.jobId,
                  s.scheduleId,
                  u.bbCandidateId!,
                  u.accessToken!,
                  createApplicationURL,
                  {
                    jobTitle: job.jobTitle,
                    locationName: job.locationName,
                    jobType: job.jobType,
                    employmentType: job.employmentType,
                  },
                  u.sessionToken || undefined
                )
              )
            );
          } catch (e) {
            // swallow errors per job
          }
        })
      );

      return { user: u, newCards };
    } catch {
      return { user: u, newCards: [] as any[] };
    }
  }));

  const newlyActive = perUser.flatMap(r => r.newCards);

  if (newlyActive.length > 0) {
    const { jsonPath, txtPath } = saveArtifacts(args.out, "active-jobs", newlyActive);
    const ms = Math.round(performance.now() - started);
    console.log(`🟢 NEW ${newlyActive.length} active job(s) in ${ms}ms → ${jsonPath} | ${txtPath}`);
  }
}

async function main() {
  const args = parseArgs();
  const users = await loadUsers();
  console.log(`Watcher (CA): users=${users.length}, interval=${args.intervalMs}ms, out="${args.out}"`);
  await pollOnce(args, users);
  setInterval(() => {
    pollOnce(args, users).catch(e => console.error("poll error:", e?.message || e));
  }, args.intervalMs);
}

main().catch((e) => {
  console.error("fatal:", e?.message || e);
  process.exit(1);
});

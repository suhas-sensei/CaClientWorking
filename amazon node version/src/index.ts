import express from "express";
import { PrismaClient } from "@prisma/client";
import bodyParser from "body-parser";
import cors from "cors";

import { getJobsFromCA } from "./utils/getJobs/getCanadaJobs";
import { getSchedulesForJob } from "./utils/getShift";
import { generateHeaderWithAuthToken } from "./consts";
import { createApplication } from "./utils/createApplication";
import { url, createApplicationURL } from "./consts";

interface User {
  id?: string;
  name: string;
  email: string;
  location: string;
  sessionToken: string;
  accessToken: string;
  bbCandidateId: string;
  headers?: Record<string, string>;
  customHeaders?: Record<string, string>; // ← NEW
}

const app = express();
const prisma = new PrismaClient();

app.use(cors());
app.use(express.json());
app.use(bodyParser.json());

// Global state
let isRunning = false;
let loopHandle: NodeJS.Timeout | null = null;
let currentLocationIndex = 0;
let availableLocations: string[] = [];
let groupedUsers: Record<string, User[]> = {};

// Caches
const schedulesCache = new Map<string, any[]>();
const JOBS_CACHE_TTL_MS = 5_000;
const jobsCache = new Map<string, { at: number; data: any[] }>();

let processedCount = 0;
let errorCount = 0;

async function getSchedules(jobId: string, headers: Record<string, string>): Promise<any[]> {
  const key = `${jobId}:${headers.authorization}`;
  if (schedulesCache.has(key)) return schedulesCache.get(key)!;
  const schedules = (await getSchedulesForJob(jobId, headers)) || [];
  schedulesCache.set(key, schedules);
  return schedules;
}

async function getJobs(user: User): Promise<any[]> {
  const cacheKey = `${user.id}_${user.location}`;
  const now = Date.now();
  const cached = jobsCache.get(cacheKey);
  if (cached && now - cached.at < JOBS_CACHE_TTL_MS) return cached.data;

  try {
    const result = await getJobsFromCA({ url, headers: user.headers! });
    const jobCards = result?.data?.searchJobCardsByLocation?.jobCards || [];
    jobsCache.set(cacheKey, { at: now, data: jobCards });
    return jobCards;
  } catch {
    return [];
  }
}

async function processUser(user: User): Promise<void> {
  try {
    const jobCards = await getJobs(user);
    if (jobCards.length === 0) return;

    await Promise.all(
      jobCards.map(async (job) => {
        const jobInfo = {
          jobId: job?.jobId,
          jobTitle: job?.jobTitle,
          jobType: job?.jobType,
          employmentType: job?.employmentType,
          locationName: job?.locationName,
        };

        if (user.location !== "Any" && jobInfo.locationName !== user.location) return;

        try {
          const schedules = await getSchedules(jobInfo.jobId, user.headers!);

          await Promise.all(
            schedules.map(async (schedule: any) => {
              try {
                const ok = await createApplication(
                  jobInfo.jobId,
                  schedule.scheduleId,
                  user.bbCandidateId,
                  user.accessToken,
                  createApplicationURL,
                  jobInfo,
                  user.sessionToken,
                  user.customHeaders // ← pass through (if set, we use them verbatim)
                );
                if (ok) processedCount++;
                else errorCount++;
              } catch {
                errorCount++;
              }
            })
          );
        } catch {
          errorCount++;
        }
      })
    );
  } catch {
    errorCount++;
  }
}

async function main({ location, users }: { location: string; users: User[] }): Promise<void> {
  if (!users || users.length === 0) return;
  await Promise.all(users.map(processUser));
}

async function initializeUsers(): Promise<void> {
  try {
    const usersData = await prisma.user.findMany();
    groupedUsers = {};
    availableLocations = [];

    usersData.forEach((user: any) => {
      const loc = user.location || "Any";
      if (!groupedUsers[loc]) {
        groupedUsers[loc] = [];
        availableLocations.push(loc);
      }
      user.headers = generateHeaderWithAuthToken(user.sessionToken);
      groupedUsers[loc].push(user);
    });

    console.log(`🚀 Initialized ${usersData.length} users across ${availableLocations.length} locations`);
  } catch (error) {
    console.error("Failed to initialize users:", error);
  }
}

const LOOP_DELAY = 200;

async function startUltraFastLoop(): Promise<void> {
  if (isRunning) return;

  isRunning = true;
  await initializeUsers();

  console.log(`🚀 Starting CA-only loop @ ${LOOP_DELAY}ms`);

  loopHandle = setInterval(async () => {
    if (!isRunning || availableLocations.length === 0) return;
    const location = availableLocations[currentLocationIndex];
    const users = groupedUsers[location];
    if (users?.length) main({ location, users }).catch(() => {});
    currentLocationIndex = (currentLocationIndex + 1) % availableLocations.length;
  }, LOOP_DELAY);
}

setInterval(() => {
  console.log(
    `⚡ Stats: ${processedCount} applied, ${errorCount} errors, cache=${schedulesCache.size + jobsCache.size}`
  );
}, 30000);

// Routes
app.post("/start", async (_req, res) => {
  try {
    if (isRunning) return res.status(400).json({ message: "Loop already running" });
    await startUltraFastLoop();
    res.json({ message: "CA-only loop started", delay: LOOP_DELAY });
  } catch (e) {
    res.status(500).json({ message: "Server error" });
  }
});

app.post("/stop", async (_req, res) => {
  try {
    if (!isRunning) return res.status(400).json({ message: "Loop is not running" });
    isRunning = false;
    if (loopHandle) clearInterval(loopHandle);
    schedulesCache.clear();
    jobsCache.clear();
    res.json({ message: "Loop stopped" });
  } catch {
    res.status(500).json({ message: "Server error" });
  }
});

app.get("/status", (_req, res) => {
  res.json({
    isRunning,
    loopDelay: LOOP_DELAY,
    currentLocation: isRunning && availableLocations.length ? availableLocations[currentLocationIndex] : null,
    totalLocations: availableLocations.length,
    totalUsers: Object.values(groupedUsers).reduce((s, u) => s + u.length, 0),
    performance: { processed: processedCount, errors: errorCount },
  });
});

// Quick one-off apply to see exact result for one combination
app.post("/debug/apply-once", async (req, res) => {
  try {
    const { userId, jobId, scheduleId } = req.body || {};
    if (!userId || !jobId || !scheduleId) {
      return res.status(400).json({ error: "userId, jobId, scheduleId are required" });
    }
    const user = await prisma.user.findUnique({ where: { id: userId } as any });
    if (!user) return res.status(404).json({ error: "User not found" });

    const ok = await createApplication(
      jobId,
      scheduleId,
      (user as any).bbCandidateId,
      (user as any).accessToken,
      createApplicationURL,
      {
        jobTitle: "(debug)",
        locationName: "(debug)",
        jobType: "(debug)",
        employmentType: "(debug)",
      },
      (user as any).sessionToken || undefined,
      (user as any).customHeaders || undefined
    );

    return res.json({ ok });
  } catch (e: any) {
    return res.status(500).json({ error: e?.message || "unknown error" });
  }
});

// User CRUD (+ customHeaders)
app.post("/user", async (req, res) => {
  const { id, name, email, location, sessionToken, accessToken, bbCandidateId, customHeaders } = req.body;
  try {
    let user;
    if (id) {
      user = await prisma.user.update({
        where: { id },
        data: { name, email, location, sessionToken, accessToken, bbCandidateId, customHeaders },
      });
    } else {
      user = await prisma.user.create({
        data: { name, email, location, sessionToken, accessToken, bbCandidateId, customHeaders },
      });
    }
    if (isRunning) await initializeUsers();
    res.json(user);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong" });
  }
});

app.get("/users", async (_req, res) => res.json(await prisma.user.findMany()));
app.get("/user/:id", async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(user);
  } catch {
    res.status(400).json({ error: "Invalid ID" });
  }
});
app.delete("/user/:id", async (req, res) => {
  try {
    await prisma.user.delete({ where: { id: req.params.id } });
    if (isRunning) await initializeUsers();
    res.json({ message: "User deleted successfully" });
  } catch {
    res.status(400).json({ error: "Invalid ID" });
  }
});

const PORT = 4000;
app.listen(PORT, async () => {
  console.log(`🚀 Server http://localhost:${PORT} (CA-only apply enabled)`);
});

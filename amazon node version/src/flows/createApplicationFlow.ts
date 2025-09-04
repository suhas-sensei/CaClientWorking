import { PrismaClient } from "@prisma/client";
import axios from "axios";
import { withLock } from "../core/lock";
import { retry } from "../core/retry";
import { buildCaHeaders, resolveRegion, buildCookieJar, buildBaseHeaders, normalizeBearer } from "../utils/createApplication/caHeaders";
import { requireAuth } from "../authStore";
import { selectScheduleCA } from "../utils/createApplication/selectSchedule";

const prisma = new PrismaClient();

function scheduleKeyOf(jobId: string, scheduleId?: string, startTime?: string) {
	return scheduleId || `${jobId}:${startTime || "na"}`;
}

export type ApplyResult = {
	ok: boolean;
	status?: number;
	reason?: string;
	applicationId?: string;
};

export async function createApplicationFlow(params: {
	userId?: string;
	jobId: string;
	jobTitle?: string;
	locationName?: string;
	jobType?: string;
	employmentType?: string;
	scheduleId: string;
}): Promise<ApplyResult> {
	const { userId, jobId, jobTitle, locationName, jobType, employmentType, scheduleId } = params;
	const logPrefix = `[APPLY start] user=${userId || "default"} jobId=${jobId} sched=${scheduleId}`;
	console.log(logPrefix, { jobTitle, locationName, jobType, employmentType });

	// Build CA apply endpoint from region/job
	const { isCA, locale, countryName, countryCode, baseHost, referer } = resolveRegion(locationName);
	const apiUrl = `${baseHost}/application/api/candidate-application/ds/create-application/`;

	// Headers baseline from store (non-breaking)
	const auth = requireAuth(userId);
	const cookieJar = buildCookieJar(auth.sessionToken || "", locale, countryCode);
	const baseHeaders = buildBaseHeaders(
		baseHost,
		referer + `&jobId=${jobId}&scheduleId=${scheduleId}&ssoEnabled=1`,
		locale,
		countryName,
		countryCode,
		auth.sessionToken || "",
		cookieJar
	);
	const bearer = normalizeBearer(auth.accessToken || "");

	// Claim key guards against double-apply
	const claimKey = scheduleKeyOf(jobId, scheduleId);
	const lockKey = `apply:${jobId}:${claimKey}`;

	return withLock(lockKey, async () => {
		// Try DB claim (best-effort if Prisma configured)
		try {
			const prismaAny = prisma as any;
			if (prismaAny.applyClaim?.create) {
				await prismaAny.applyClaim.create({ data: { jobId, scheduleKey: claimKey, userId: userId || "default" } });
				console.log(`[CLAIMED] ${lockKey}`);
			}
		} catch (e: any) {
			// Unique violation → already claimed
			if (e?.code === "P2002" || String(e?.message || "").toLowerCase().includes("unique")) {
				console.warn(`[SKIP already-claimed] ${lockKey}`);
				return { ok: false, status: 409, reason: "already-claimed" };
			}
			// If prisma not migrated, proceed anyway; in-memory lock still guards within process
		}

		const payload = {
			jobId,
			dspEnabled: true,
			scheduleId,
			candidateId: auth.candidateId,
			activeApplicationCheckEnabled: true,
		};

		const headerVariants: Array<Record<string, string>> = [
			{ ...baseHeaders, authorization: auth.accessToken || "" },
			{ ...baseHeaders, authorization: bearer },
			{ ...baseHeaders, authorization: bearer, "sec-fetch-site": "same-origin" },
		];

		const tryOnce = async () => {
			for (let attempt = 0; attempt < headerVariants.length; attempt++) {
				const headersForCreate = headerVariants[attempt];
				try {
					const res = await axios.post(apiUrl, payload, {
						headers: headersForCreate,
						withCredentials: true,
						validateStatus: () => true,
					});
					console.log(`[APPLY try] user=${userId || "default"} jobId=${jobId} sched=${scheduleId} attempt=${attempt + 1} status=${res.status}`);
					if (res.status === 200 || res.status === 201) {
						const applicationId =
							(res.data && res.data.data && res.data.data.applicationId) ||
							(res.data && res.data.applicationId) ||
							(res.data && res.data.id);
						console.log(`[APPLY success] user=${userId || "default"} jobId=${jobId} sched=${scheduleId} applicationId=${applicationId || "n/a"}`);

						// Try to select the schedule immediately
						try {
							if (isCA && applicationId && scheduleId) {
								const ok = await selectScheduleCA(baseHost, headersForCreate, String(applicationId), jobId, scheduleId);
								if (ok) console.log(`[SELECT success] user=${userId || "default"} jobId=${jobId} sched=${scheduleId}`);
								else console.warn(`[SELECT warn] user=${userId || "default"} jobId=${jobId} sched=${scheduleId}`);
							}
						} catch (e: any) {
							console.warn(`[SELECT error] user=${userId || "default"} jobId=${jobId} sched=${scheduleId} msg=${e?.message}`);
						}

						return { ok: true, status: res.status, applicationId };
					}

					if (res.status === 401 || res.status === 402 || res.status === 409 || (res.status >= 500 && res.status < 600)) {
						const err: any = new Error(`apply failed ${res.status}`);
						err.status = res.status;
						throw err;
					}

					// Non-retryable
					return { ok: false, status: res.status, reason: String(res.data?.message || res.data?.error || res.status) };
				} catch (e: any) {
					// let retry wrapper handle
					throw e;
				}
			}
			return { ok: false, status: 500, reason: "variants-exhausted" };
		};

		try {
			const result = await retry(tryOnce, { tries: 3, baseMs: 300, maxMs: 1200 });
			return result;
		} catch (e: any) {
			console.warn(`[APPLY fail] user=${userId || "default"} jobId=${jobId} sched=${scheduleId} msg=${e?.message}`);
			return { ok: false, status: e?.status, reason: e?.message };
		}
	});
} 
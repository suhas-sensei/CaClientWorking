// bot-node/amazon node version/src/utils/createApplication/index.ts
import axios from "axios";
import { sendMessage } from "..";
import { resolveRegion, buildCookieJar, buildBaseHeaders, normalizeBearer } from "./caHeaders";
import { preflightProfile } from "./preflight";
import { selectScheduleCA } from "./selectSchedule";

interface CreateApplicationPayload {
  jobId: string;
  dspEnabled: boolean;
  scheduleId: string;
  candidateId: string;
  activeApplicationCheckEnabled: boolean;
}

interface JobData {
  jobTitle: string;
  locationName: string;
  jobType: string;
  employmentType: string;
}

/**
 * Canada-aware createApplication
 * NOTE on param 7: `sessionTokenOrCookie`:
 * - If you pass a pure CA session token: we use it.
 * - If you pass an old cookie string: we try to extract "Session|<token>".
 */
export async function createApplication(
  jobId: string,
  scheduleId: string,
  bbCandidateId: string,
  accessToken: string,       // token from CA login flow (idToken or accessToken)
  API_URL: string,           // kept for signature compatibility; unused here
  jobData: JobData,
  sessionTokenOrCookie: string, // session token preferred; cookie accepted for backward compatibility
  userId?: string
): Promise<boolean> {
  // ——— Region / Locale ———
  const { isCA, locale, countryName, countryCode, baseHost, referer } = resolveRegion(
    jobData.locationName
  );

  // Build CA-specific apply URL
  const apiUrl = `${baseHost}/application/api/candidate-application/ds/create-application/`;

  // ——— Session token extraction (backward compatible) ———
  // If user provided a cookie string with "Session|<token>" try to extract.
  let sessionToken = sessionTokenOrCookie || "";
  const sessionMatch = sessionTokenOrCookie?.match(/Session\|([^;|]+)/i);
  if (sessionMatch && sessionMatch[1]) {
    sessionToken = sessionMatch[1];
  }

  if (!sessionToken) {
    console.error("❌ Missing CA session token. Provide the token from hiring.amazon.ca login.");
    // We'll still try, but CA is likely to return 402.
  }

  // ——— Cookies + Headers ———
  const cookieJar = buildCookieJar(sessionToken, locale, countryCode);
  const baseHeaders = buildBaseHeaders(
    baseHost,
    // Ensure referer has the locale segment (ca/en or us/en)
    referer + `&jobId=${jobId}&scheduleId=${scheduleId}&ssoEnabled=1`,
    locale,
    countryName,
    countryCode,
    sessionToken,
    cookieJar
  );

  // Normalize tokens for retries
  const bearer = normalizeBearer(accessToken);

  // ——— Optional preflight (log only, doesn’t block) ———
  if (isCA) {
    await preflightProfile(baseHost, { ...baseHeaders, authorization: bearer });
  }

  const payload: CreateApplicationPayload = {
    jobId,
    dspEnabled: true,
    scheduleId,
    candidateId: bbCandidateId,
    activeApplicationCheckEnabled: true,
  };

  // Try common CA auth variants
  const headerVariants: Array<Record<string, string>> = [
    { ...baseHeaders, authorization: accessToken }, // raw
    { ...baseHeaders, authorization: bearer },      // Bearer
    { ...baseHeaders, authorization: bearer, "sec-fetch-site": "same-origin" }, // stricter
  ];

  try {
    for (let attempt = 0; attempt < headerVariants.length; attempt++) {
      const headersForCreate = headerVariants[attempt];
      const res = await axios.post(apiUrl, payload, {
        headers: headersForCreate,
        withCredentials: true,
        validateStatus: () => true,
      });

      if (res.status === 401) {
        console.warn(`[CA apply] 401 for userId=${userId || "default"} jobId=${jobId}`);
      }

      console.log(`[CA apply] attempt=${attempt + 1} status=${res.status}`, res.data);

      if (res.status === 200 || res.status === 201) {
        const notification = {
          Title: jobData.jobTitle,
          Location: jobData.locationName,
          Type: jobData.jobType,
          Employment_Type: jobData.employmentType,
        };
        console.log("✅ CA application created:", { jobId, scheduleId });
        sendMessage(notification);

        // --- NEW: Immediately select the shift for CA so we don’t stay at SHIFT_SELECTION_PENDING ---
        try {
          const applicationId =
            (res.data && res.data.data && res.data.data.applicationId) ||
            (res.data && res.data.applicationId) ||
            (res.data && res.data.id);

          const isCARegion = /,\s*[A-Z]{2}$|Canada/i.test(jobData.locationName || "");
          if (isCARegion && applicationId && scheduleId) {
            const ok = await selectScheduleCA(baseHost, headersForCreate, String(applicationId), jobId, scheduleId);
            if (ok) {
              console.log("🎯 CA schedule selected/locked:", { applicationId, jobId, scheduleId });
            } else {
              console.warn("⚠️ CA schedule selection did not confirm success. Application may remain pending.");
            }
          } else {
            console.log("ℹ️ Skipping CA schedule select (non-CA, missing applicationId or scheduleId).", {
              isCA: isCARegion,
              hasAppId: !!applicationId,
              hasSched: !!scheduleId,
            });
          }
        } catch (e: any) {
          console.warn("⚠️ CA schedule select step errored:", e?.message || e);
        }
        // --- END NEW ---

        return true;
      }

      if (res.status === 401 || res.status === 402) {
        console.warn(
          `⚠️ CA auth failed (status ${res.status}) on attempt ${attempt + 1}. Message:`,
          (res.data && (res.data.message || res.data.error || JSON.stringify(res.data))) || "N/A"
        );
        // continue loop
      } else {
        console.error("❌ CA application failed (non-auth):", {
          jobId,
          scheduleId,
          status: res.status,
          body: res.data,
        });
        break; // non-auth errors likely won’t be fixed by auth variant swap
      }
    }

    console.error("❌ CA createApplication exhausted all header variants. Likely causes:\n" +
      "- CA session token is missing/expired or from US region\n" +
      "- bbCandidateId not tied to this CA session/account\n" +
      "- jobId/scheduleId invalid for this candidate or region\n" +
      "- referer/locale not aligned to /application/ca/en");
    return false;
  } catch (err: any) {
    console.error("❌ Error creating CA application:", err?.message || err);
    return false;
  }
}

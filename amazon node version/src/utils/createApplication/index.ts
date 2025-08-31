import axios from "axios";
import { sendMessage } from "..";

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

/** Build fallback variants when custom headers are not provided. */
function buildFallbackCombos(
  accessToken?: string,
  sessionToken?: string,
  candidateId?: string
): Array<{ headers: Record<string, string>; withCredentials?: boolean; name: string }> {
  const base: Record<string, string> = {
    accept: "application/json, text/plain, */*",
    "content-type": "application/json;charset=UTF-8",
    origin: "https://hiring.amazon.com",
    pragma: "no-cache",
    "cache-control": "no-cache",
    referer: "https://hiring.amazon.com/application/ca/?CS=true",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
    country: "Canada",
    "accept-language": "en-CA,en-US;q=0.9",
  };

  const ck = (a?: string, s?: string) =>
    [a ? `bb-access-token=${a}` : null, s ? `bb-session=${s}` : null]
      .filter(Boolean)
      .join("; ");

  const combos: Array<{ headers: Record<string, string>; withCredentials?: boolean; name: string }> = [];

  if (accessToken) {
    combos.push({
      name: "access-bearer+cookies+candidate",
      headers: {
        ...base,
        authorization: accessToken.startsWith("Bearer ") ? accessToken : `Bearer ${accessToken}`,
        cookie: ck(accessToken, sessionToken),
        "x-bb-candidate-id": candidateId || "",
      },
      withCredentials: true,
    });
    combos.push({
      name: "ds-access-flavor+cookies",
      headers: {
        ...base,
        authorization: `Bearer Status|logged-in|Access|${accessToken}`,
        cookie: ck(accessToken, sessionToken),
      },
      withCredentials: true,
    });
    combos.push({
      name: "access-raw+cookie-access",
      headers: { ...base, authorization: accessToken, cookie: ck(accessToken, undefined) },
      withCredentials: true,
    });
    combos.push({
      name: "x-bb-access-token/x-bb-session",
      headers: {
        ...base,
        "x-bb-access-token": accessToken,
        ...(sessionToken ? { "x-bb-session": sessionToken } : {}),
        cookie: ck(accessToken, sessionToken),
      },
      withCredentials: true,
    });
  }

  if (sessionToken) {
    combos.push({
      name: "session-bearer",
      headers: {
        ...base,
        authorization: sessionToken.startsWith("Bearer ")
          ? sessionToken
          : `Bearer Status|logged-in|Session|${sessionToken}`,
      },
    });
    combos.push({
      name: "cookies-only",
      headers: { ...base, cookie: ck(accessToken, sessionToken) },
      withCredentials: true,
    });
    combos.push({
      name: "session-plain-bearer",
      headers: {
        ...base,
        authorization: sessionToken.startsWith("Bearer ") ? sessionToken : `Bearer ${sessionToken}`,
      },
    });
  }

  combos.push({ name: "base-only", headers: { ...base } });
  return combos;
}

export async function createApplication(
  jobId: string,
  scheduleId: string,
  bbCandidateId: string,
  accessToken: string,
  API_URL: string,
  jobData: JobData,
  sessionToken?: string,
  customHeaders?: Record<string, string> // ← NEW
): Promise<boolean> {
  const payload: CreateApplicationPayload = {
    jobId,
    dspEnabled: true,
    scheduleId,
    candidateId: bbCandidateId,
    activeApplicationCheckEnabled: true,
  };

  // If you provided exact headers (copied from DevTools), use them verbatim.
  if (customHeaders && Object.keys(customHeaders).length) {
    const headers = { ...customHeaders };
    // set a sane referer if not provided
    headers.referer ??= `https://hiring.amazon.com/application/ca/?CS=true&jobId=${jobId}&locale=en-CA&scheduleId=${scheduleId}&ssoEnabled=1`;
    headers.origin ??= "https://hiring.amazon.com";
    headers["content-type"] ??= "application/json;charset=UTF-8";
    headers.accept ??= "application/json, text/plain, */*";

    const resp = await axios.post(API_URL, payload, {
      headers,
      withCredentials: Boolean(headers.cookie),
      timeout: 15000,
      validateStatus: () => true,
    });

    if (resp.status >= 200 && resp.status < 300) {
      console.log(`✅ Application created (custom headers) job=${jobId}, schedule=${scheduleId}`);
      sendMessage({
        Title: jobData.jobTitle,
        Location: jobData.locationName,
        Type: jobData.jobType,
        Employment_Type: jobData.employmentType,
      });
      return true;
    }
    const hint =
      resp.headers?.["www-authenticate"] ||
      resp.headers?.["x-amzn-errortype"] ||
      resp.data?.errorMessage ||
      JSON.stringify(resp.data);
    console.error(`❌ create-application (custom) ${resp.status}. Hint: ${hint}`);
    return false;
  }

  // Otherwise fall back to our best-guess variants
  const combos = buildFallbackCombos(accessToken, sessionToken, bbCandidateId);
  for (const { headers, withCredentials, name } of combos) {
    const resp = await axios.post(API_URL, payload, {
      headers,
      withCredentials: Boolean(withCredentials),
      timeout: 12000,
      validateStatus: () => true,
    });

    if (resp.status >= 200 && resp.status < 300) {
      console.log(`✅ Application created (variant=${name}) job=${jobId}, schedule=${scheduleId}`);
      sendMessage({
        Title: jobData.jobTitle,
        Location: jobData.locationName,
        Type: jobData.jobType,
        Employment_Type: jobData.employmentType,
      });
      return true;
    }

    if (resp.status === 401 || resp.status === 403) {
      const hint =
        resp.headers?.["www-authenticate"] ||
        resp.headers?.["x-amzn-errortype"] ||
        resp.data?.errorMessage ||
        JSON.stringify(resp.data);
      console.warn(`⚠️  Variant "${name}" rejected (${resp.status}). Hint: ${hint}`);
      continue;
    }

    console.error(
      `❌ create-application failed variant "${name}" (status=${resp.status}):`,
      typeof resp.data === "string" ? resp.data.slice(0, 300) : resp.data
    );
    return false;
  }

  console.error("❌ All auth variants failed with 401/403 (unauthorized).");
  return false;
}

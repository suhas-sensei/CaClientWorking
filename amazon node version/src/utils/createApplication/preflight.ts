// bot-node/amazon node version/src/utils/createApplication/preflight.ts
import axios from "axios";

export async function preflightProfile(
  baseHost: string,
  headers: Record<string, string>
): Promise<void> {
  try {
    // This endpoint name can vary; we only use it to sanity-check the session.
    // If you see 401/402 here, the CA session is invalid or region-mismatched.
    const url = `${baseHost}/application/api/candidate/me`;
    const res = await axios.get(url, {
      headers,
      withCredentials: true,
      validateStatus: () => true,
    });
    console.log(`[CA preflight] status=${res.status} body=`, res.data);
  } catch (e: any) {
    console.warn(`[CA preflight] error: ${e?.message || e}`);
  }
} 
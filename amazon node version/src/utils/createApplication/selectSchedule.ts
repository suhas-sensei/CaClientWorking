// src/utils/createApplication/selectSchedule.ts
import axios from "axios";

export async function selectScheduleCA(
  baseHost: string,
  headers: Record<string, string>,
  applicationId: string,
  jobId: string,
  scheduleId: string
): Promise<boolean> {
  // Some CA tenants expose different DS routes; we’ll try several safe variants.
  const urls = [
    `${baseHost}/application/api/candidate-application/ds/select-job-schedule/`,
    `${baseHost}/application/api/candidate-application/ds/select-schedule/`,
    `${baseHost}/application/api/candidate-application/select-job-schedule/`,
    `${baseHost}/application/api/candidate-application/select-schedule/`,
  ];

  // Payload shape variants seen across HVH deployments
  const payloads: any[] = [
    { applicationId, jobId, scheduleId },
    { applicationId, jobScheduleSelected: { jobId, scheduleId } },
  ];

  for (let u = 0; u < urls.length; u++) {
    const url = urls[u];
    for (let p = 0; p < payloads.length; p++) {
      try {
        const res = await axios.post(url, payloads[p], {
          headers,
          withCredentials: true,
          validateStatus: () => true,
        });
        console.log(`[CA selectSchedule] try url#${u + 1} payload#${p + 1} → status=${res.status}`, res.data);

        if (res.status === 200 || res.status === 201) {
          // Many backends return an updated application state here; we just accept 200/201 as success.
          return true;
        }

        // If explicitly unauthorized, let the next variant try; otherwise bail early on 4xx that aren't auth
        if (res.status !== 401 && res.status !== 402) break;
      } catch (e: any) {
        console.warn(`[CA selectSchedule] error on url#${u + 1} payload#${p + 1}:`, e?.message || e);
      }
    }
  }

  console.error("[CA selectSchedule] All variants failed. Schedule may remain pending.");
  return false;
} 
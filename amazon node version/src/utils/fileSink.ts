import fs from "fs";
import path from "path";

export function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function summarizeRow(j: any): string {
  return [
    j.jobId,
    j.jobTitle,
    j.locationName ?? j.city ?? "",
    j.employmentType ?? j.jobType ?? "",
    (j.scheduleCount ?? (Array.isArray(j.schedules) ? j.schedules.length : "")),
    j.firstDayOnSiteL10N ?? ""
  ].filter(Boolean).join("\t");
}

export function saveArtifacts(dir: string, baseName: string, payload: any[]) {
  ensureDir(dir);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const base = path.join(dir, `${baseName}-${stamp}`);

  const jsonPath = `${base}.json`;
  const txtPath = `${base}.txt`;

  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2));
  fs.writeFileSync(txtPath, payload.map(summarizeRow).join("\n"));

  return { jsonPath, txtPath };
}

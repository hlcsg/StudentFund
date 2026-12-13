import { id } from "ethers";

// Only hash the stable, fictional reference. Never derive this from student data.
export const applicationKey = (reference: string) => id(reference);

export const applications = [
  { id: "sf-101", title: "Lin's Tuition Campaign", school: "Demo University", purpose: "A computer science student seeking help with this semester's tuition." },
  { id: "sf-102", title: "Chen's Tuition Campaign", school: "Demo University", purpose: "A social work student seeking help with this semester's tuition." },
  { id: "sf-103", title: "Hsu's Tuition Campaign", school: "Demo University", purpose: "A design student seeking help with this semester's tuition." },
] as const;

export type Application = (typeof applications)[number];
export type DemoRecords = Record<string, { decision: "approved" | "rejected"; campaignId?: string }>;

export function readDemoRecords(key: string): DemoRecords {
  try {
    const records = JSON.parse(localStorage.getItem(key) ?? "{}");
    return records && typeof records === "object" && !Array.isArray(records) ? records : {};
  } catch { return {}; }
}

export function writeDemoRecords(key: string, records: DemoRecords) {
  try { localStorage.setItem(key, JSON.stringify(records)); } catch { /* The demo still works within the open page. */ }
}

export const applications = [
  { id: "sf-101", title: "林同學學費募款", school: "示範大學", purpose: "就讀資訊工程系，申請本學期學費補助。" },
  { id: "sf-102", title: "陳同學學費募款", school: "示範大學", purpose: "就讀社會工作系，申請本學期學費補助。" },
  { id: "sf-103", title: "許同學學費募款", school: "示範大學", purpose: "就讀設計系，申請本學期學費補助。" },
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

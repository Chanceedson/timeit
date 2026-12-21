export type Weight = "low" | "medium" | "high";
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;
export type Day = (typeof DAYS)[number];

export interface Unavailability {
  id: string;
  label: string;
  room: string;
  days: Day[];
  start: number;
  end: number;
  enabled: boolean;
}

export interface Rules {
  operating_hours: { start: number; end: number };
  lunch: { enabled: boolean; start: number; end: number };
  unavailability: Unavailability[];
  spread: { enabled: boolean; days: 2 | 3; weight: Weight };
  math_window: { enabled: boolean; weight: Weight; tag_prefixes: string[]; start: number; end: number };
  retakers: { enabled: boolean; weight: Weight };
}

export type RoomType = "lecture_room" | "technical_lab" | "computer_lab";
export const ROOM_TYPES: { id: RoomType; label: string }[] = [
  { id: "lecture_room", label: "Lecture room" },
  { id: "technical_lab", label: "Technical lab" },
  { id: "computer_lab", label: "Computer lab" },
];

/** The colours used by the published SET timetables. */
export const ORIGINAL_PALETTE = [
  "#ffff00", "#a8d08d", "#c5d9f1", "#fde9d9", "#b1a0c7", "#d9d9d9",
  "#f79646", "#9bbb59", "#c4d79b", "#d8e4bc", "#ccc0da", "#fcd5b4",
];

export interface Lecturer { id: string; name: string }
export interface Room { name: string; type: RoomType }
export interface SessionSpec {
  id: string;
  code: string;
  name: string;
  kind: "theory" | "practical";
  hours: number;
  room_type: RoomType;
  required_lab?: string | null;
  lecturer: string;
  co_lecturers?: string[];
  assistants: string[];
  cohorts: string[];
  elective_group: string | null;
  shared_with: string | null;
  split_by_cohort?: boolean;
  time_window?: string | null;
  color: string | null;
  retaker_cohorts: string[];
  required_hours: number | null;
  required_practical_hours: number | null;
}
export interface Dataset { lecturers: Lecturer[]; rooms: Room[]; cohorts: string[]; sessions: SessionSpec[] }

export interface CourseHours {
  code: string;
  name: string;
  required: number | null;
  required_practical: number | null;
  checked: boolean;
  issues: string[];
  cohorts: { cohort: string; total: number; practical: number; theory: number }[];
}

export interface Diagnostic { message: string; fix: string; targets: string[]; sessions: string[] }
export interface Health {
  diagnostics: Diagnostic[];
  hours: CourseHours[];
  problems: string[];
  warnings: string[];
  week_hours: number;
  longest_block: number;
  room_types: { type: RoomType; label: string; rooms: number; demand: number; capacity: number; pct: number }[];
  cohorts: { id: string; demand: number; capacity: number; pct: number }[];
  lecturers: { id: string; name: string; demand: number; capacity: number; pct: number }[];
}

export interface Meta {
  rooms: Room[];
  lecturers: Lecturer[];
  days: Day[];
  weights: Weight[];
  cohorts: string[];
  session_count: number;
}

export interface SessionRow {
  sid: string;
  course: string;
  code: string;
  name: string;
  color: string;
  kind: string;
  co_lecturers?: string[];
  assistants: string[];
  day: Day;
  start: number;
  end: number;
  room: string;
  lecturer: string;
  cohorts: string[];
  slot: string | null;
}

export type CellState = "booked" | "free" | "blocked" | "lunch";
export interface RoomUtil {
  name: string;
  type: RoomType;
  sessions: number;
  booked: number;
  available: number;
  pct: number;
  busiest_day: { day: Day; booked: number };
  by_day: { day: Day; booked: number; available: number }[];
  cells: Record<string, CellState[]>;
}

export interface RetakerClash {
  session_id: string;
  retaken: string;
  cohort: string;
  conflicting: string;
  day: Day;
  start: number;
  end: number;
}

export interface Schedule {
  status: "OPTIMAL" | "FEASIBLE" | "INFEASIBLE" | "UNKNOWN" | "MODEL_INVALID";
  diagnostics?: Diagnostic[];
  report: {
    objective?: number;
    spread_violations?: number;
    spread_days?: 2 | 3;
    spread_fallbacks?: number;
    spread_pairs_total?: number;
    math_violations?: number;
    math_sessions_total?: number;
    elective_slots?: number;
    retaker_overlaps?: number;
    retaker_pairs_total?: number;
  };
  checks: { conflicts?: string[]; split_practicals?: string[]; rules?: string[] };
  cohorts: string[];
  sessions: SessionRow[];
  hours?: [number, number];
  lunch?: { enabled: boolean; start: number; end: number };
  reasons: string[];
  health?: Health;
  utilization?: RoomUtil[];
  retaker_clashes?: string[];
  retaker_clash_details?: RetakerClash[];
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const d = (await res.json()).detail;
      if (typeof d === "string") msg = d;
      else if (Array.isArray(d))
        msg = d.map((e: { msg: string }) => e.msg.replace(/^Value error, /, "")).join("; ");
    } catch {
      /* keep statusText */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export interface ImportIssue { level: "error" | "warning"; table: string; row: number | null; column: string | null; heading?: string; message: string }
export interface Counts { sessions: number; courses: number; lecturers: number; rooms: number; cohorts: number }
export interface ImportReport {
  ok: boolean;
  applied: boolean;
  tables_found: Record<string, number>;
  files: string[];
  before: Counts;
  after: Counts | null;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  more_errors: number;
  data_problems: string[];
  data_notes: string[];
}
export interface SampleInfo { id: string; label: string; description: string; available: boolean }
export interface FormatGuide { tables: Record<string, { column: string; required: boolean; help: string }[]>; notes: string[] }

export const api = {
  schedule: () => req<Schedule | null>("/api/schedule"),
  meta: () => req<Meta>("/api/meta"),
  rules: () => req<Rules>("/api/rules"),
  saveRules: (r: Rules) => req<Rules>("/api/rules", json("PUT", r)),
  resetRules: () => req<Rules>("/api/rules/reset", json("POST")),
  dataset: () => req<Dataset>("/api/dataset"),
  saveDataset: (d: Dataset) => req<Dataset>("/api/dataset", json("PUT", d)),
  resetDataset: () => req<Dataset>("/api/dataset/reset", json("POST")),
  health: (d: Dataset) => req<Health>("/api/dataset/health", json("POST", d)),
  samples: () => req<SampleInfo[]>("/api/samples"),
  loadSample: (id: string) => req<ImportReport>(`/api/samples/${id}/load`, json("POST")),
  formatGuide: () => req<FormatGuide>("/api/import-format"),
  upload: (files: File[], apply: boolean) => {
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    return req<ImportReport>(`/api/upload?apply=${apply}`, { method: "POST", body: fd });
  },
  generate: (seconds = 20) => req<Schedule>(`/api/generate?time_limit=${seconds}`, json("POST")),
};

export const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

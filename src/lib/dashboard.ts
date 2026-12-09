// Dashboard หน้าแรก: แผนก, ช่วงวันที่ และปุ่มช่วงวันที่สำเร็จรูป (pure — ใช้ได้ทั้ง client และ server)
import { can, type PermissionMap } from "./rbac";

export type DepartmentKey = "crm" | "inventory" | "purchase" | "engineer";

/** แผนกบน dashboard — เห็นแผนกเมื่อมีสิทธิ์ "ดู" อย่างน้อย 1 เมนูในรายการ (แต่ละส่วนในแผนกเช็คสิทธิ์ของเมนูนั้นเอง) */
export const DEPARTMENTS: { key: DepartmentKey; label: string; menuKeys: string[] }[] = [
  { key: "crm", label: "การขาย (CRM)", menuKeys: ["crm.project", "crm.plan"] },
  { key: "inventory", label: "คลังสินค้า", menuKeys: ["inventory.receipt", "inventory.issue", "inventory.delivery"] },
  { key: "purchase", label: "จัดซื้อ", menuKeys: ["purchase.request", "purchase.order", "purchase.return"] },
  { key: "engineer", label: "ถอดแบบ/ติดตั้ง", menuKeys: ["engineer.document"] },
];

export function visibleDepartments(perms: PermissionMap) {
  return DEPARTMENTS.filter((d) => d.menuKeys.some((k) => can(perms, k, "view")));
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isIso = (v: unknown): v is string => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** บวก/ลบวันของ "YYYY-MM-DD" */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type DateRange = { from: string; to: string };

export const RANGE_PRESETS = [
  { key: "today", label: "วันนี้" },
  { key: "7d", label: "7 วันล่าสุด" },
  { key: "30d", label: "30 วันล่าสุด" },
  { key: "month", label: "เดือนนี้" },
  { key: "lastMonth", label: "เดือนที่แล้ว" },
  { key: "year", label: "ปีนี้" },
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number]["key"];

export function presetRange(preset: RangePreset, today: string): DateRange {
  const [y, m] = today.split("-");
  const monthStart = `${y}-${m}-01`;
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "month":
      return { from: monthStart, to: today };
    case "lastMonth": {
      const lastEnd = addDays(monthStart, -1);
      return { from: `${lastEnd.slice(0, 7)}-01`, to: lastEnd };
    }
    case "year":
      return { from: `${y}-01-01`, to: today };
  }
}

/** ช่วงวันที่จาก query (?from=&to=) — ค่าเริ่มต้น = ต้นเดือนถึงวันนี้, กลับด้านให้ถ้า from > to */
export function parseDashboardRange(from: unknown, to: unknown, today: string): DateRange {
  const def = presetRange("month", today);
  let f = isIso(from) ? from : def.from;
  let t = isIso(to) ? to : isIso(from) ? today : def.to;
  if (f > t) [f, t] = [t, f];
  return { from: f, to: t };
}

/** preset ที่ตรงกับช่วงวันที่ (ไว้ไฮไลต์ปุ่ม) */
export function matchPreset(range: DateRange, today: string): RangePreset | null {
  for (const p of RANGE_PRESETS) {
    const r = presetRange(p.key, today);
    if (r.from === range.from && r.to === range.to) return p.key;
  }
  return null;
}

/** สัดส่วนเป็น % (ปัดเป็นจำนวนเต็ม) — ตัวหารเป็น 0 คืน null */
export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);

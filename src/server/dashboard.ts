import "server-only";
// ข้อมูล Dashboard หน้าแรก แยกตามแผนก — ทุกส่วนเช็คสิทธิ์ "ดู" ของเมนูที่เกี่ยวข้อง (ไม่มีสิทธิ์ = ไม่คำนวณ/ไม่ส่งข้อมูล)
import { prisma } from "@/lib/db";
import { can } from "@/lib/rbac";
import { formatNumber, fullName } from "@/lib/format";
import { PROJECT_STATUSES, PROJECT_STATUS_LABELS, WORK_PLAN_STATUS_LABELS } from "@/lib/crm";
import { ENGINEER_STATUS_LABELS, ENGINEER_STEPS, URGENCY_LABELS, WORK_TYPE_LABELS } from "@/lib/engineer-workflow";
import { STATUS_LABELS } from "@/lib/approval";
import { DELIVERY_STATUS_LABELS } from "@/lib/delivery";
import { ISSUE_TYPE_LABELS, RECEIPT_STATUS_LABELS, dateOnly } from "@/lib/stock-rules";
import { percent, type DateRange, type DepartmentKey } from "@/lib/dashboard";
import { dayRange, timeRange } from "@/server/reports/common";
import type { CurrentUser } from "@/lib/session";

export type Kpi = {
  label: string;
  value: number | null;
  /** money = ทศนิยม 2 ตำแหน่ง, percent = ต่อท้าย % */
  format?: "number" | "money" | "percent" | "km";
  hint?: string;
  /** ค่าปัจจุบัน ไม่ขึ้นกับช่วงวันที่ */
  current?: boolean;
  tone?: "warning";
};

export type BarRow = { label: string; value: number; sub?: string };
export type BarChart = { title: string; rows: BarRow[]; format?: "number" | "money" | "km"; unit?: string; note?: string };

export type DashboardSection = { key: string; title: string; href: string; kpis: Kpi[]; charts: BarChart[] };

type Ctx = { user: CurrentUser; range: DateRange; today: string };

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((a, r) => a + f(r), 0);

/** นับตามคีย์ แล้วเรียงตามลำดับ keys (แสดงทุกคีย์แม้เป็น 0) */
function countBy<K extends string>(rows: { status: K }[], keys: readonly K[], labels: Record<K, string>): BarRow[] {
  const m = new Map<K, number>();
  for (const r of rows) m.set(r.status, (m.get(r.status) ?? 0) + 1);
  return keys.map((k) => ({ label: labels[k], value: m.get(k) ?? 0 }));
}

/** รวมตามกลุ่ม (เช่น พนักงาน) เรียงมาก→น้อย ตัดที่ limit */
function groupTop<T>(rows: T[], key: (r: T) => string, value: (r: T) => number, sub?: (items: T[]) => string, limit = 8): BarRow[] {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return [...m.entries()]
    .map(([label, items]) => ({ label, value: sum(items, value), sub: sub?.(items) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

const f = (r: DateRange) => ({ from: r.from, to: r.to });

// ───────────── การขาย (CRM) ─────────────

const WON_STATUSES = PROJECT_STATUSES.slice(PROJECT_STATUSES.indexOf("WON"));
const OPEN_STATUSES = PROJECT_STATUSES.slice(0, PROJECT_STATUSES.indexOf("WON"));

async function crmSections({ user, range }: Ctx): Promise<DashboardSection[]> {
  const out: DashboardSection[] = [];
  if (can(user.permissions, "crm.project", "view")) {
    const [projects, forecast] = await Promise.all([
      prisma.project.findMany({
        where: { deletedAt: null, createdAt: timeRange(f(range)) },
        select: { status: true, value: true, salesRep: { select: { firstName: true, lastName: true } } },
      }),
      prisma.project.findMany({
        where: { deletedAt: null, status: { in: [...OPEN_STATUSES] }, expectedCloseDate: dayRange(f(range)) },
        select: { value: true, probability: true },
      }),
    ]);
    const won = projects.filter((p) => (WON_STATUSES as readonly string[]).includes(p.status));
    out.push({
      key: "projects",
      title: "โครงการ",
      href: "/crm/projects",
      kpis: [
        { label: "โครงการใหม่", value: projects.length, hint: "สร้างในช่วงวันที่" },
        { label: "มูลค่าโครงการใหม่", value: sum(projects, (p) => n(p.value)), format: "money" },
        { label: "ปิดได้", value: won.length, hint: `มูลค่า ${formatNumber(sum(won, (p) => n(p.value)), 2)} บาท` },
        { label: "อัตราปิดได้", value: percent(won.length, projects.length), format: "percent", hint: "ปิดได้ ÷ โครงการใหม่" },
        {
          label: "คาดการณ์ปิดดีลในช่วงนี้",
          value: sum(forecast, (p) => (n(p.value) * n(p.probability)) / 100),
          format: "money",
          hint: `${forecast.length} โครงการที่ยังไม่ปิด (มูลค่า × % โอกาสสำเร็จ)`,
        },
      ],
      charts: [
        { title: "โครงการใหม่ตามสถานะปัจจุบัน", rows: countBy(projects, PROJECT_STATUSES, PROJECT_STATUS_LABELS), unit: "โครงการ" },
        {
          title: "มูลค่าโครงการใหม่ตามพนักงานขาย",
          rows: groupTop(
            projects,
            (p) => fullName(p.salesRep) || "ไม่ระบุพนักงานขาย",
            (p) => n(p.value),
            (items) => `${items.length} โครงการ`,
          ),
          format: "money",
          unit: "บาท",
        },
      ],
    });
  }
  if (can(user.permissions, "crm.plan", "view")) {
    const plans = await prisma.workPlan.findMany({
      where: { plannedStart: timeRange(f(range)) },
      select: { status: true, distanceKm: true, employee: { select: { firstName: true, lastName: true } } },
    });
    const done = plans.filter((p) => p.status === "DONE").length;
    out.push({
      key: "plans",
      title: "แผนการทำงาน",
      href: "/crm/plans",
      kpis: [
        { label: "แผนการทำงาน", value: plans.length, hint: "ตามวันเวลาเริ่ม (วางแผน)" },
        { label: "เสร็จสิ้น", value: done, hint: `${percent(done, plans.length) ?? 0}% ของแผนทั้งหมด` },
        { label: "ยังไม่เสร็จ", value: plans.filter((p) => p.status === "PLANNED" || p.status === "CHECKED_IN").length },
        { label: "ระยะทางรวม", value: sum(plans, (p) => n(p.distanceKm)), format: "km" },
      ],
      charts: [
        { title: "แผนการทำงานตามสถานะ", rows: countBy(plans, ["PLANNED", "CHECKED_IN", "DONE", "CANCELLED"] as const, WORK_PLAN_STATUS_LABELS), unit: "แผน" },
        {
          title: "แผนการทำงานตามพนักงาน",
          rows: groupTop(
            plans,
            (p) => fullName(p.employee),
            () => 1,
            (items) => `เสร็จ ${items.filter((i) => i.status === "DONE").length} · ${formatNumber(sum(items, (i) => n(i.distanceKm)), 1)} กม.`,
          ),
          unit: "แผน",
        },
      ],
    });
  }
  return out;
}

// ───────────── คลังสินค้า ─────────────

/** สินค้าที่เคลื่อนไหวมากที่สุด (สุทธิ รวมการยกเลิก) */
async function topMovedProducts(range: DateRange, types: ("RECEIPT" | "RECEIPT_REVERSAL" | "ISSUE" | "ISSUE_REVERSAL")[], sign: 1 | -1): Promise<BarRow[]> {
  const grouped = await prisma.stockMovement.groupBy({
    by: ["productId"],
    where: { type: { in: types }, occurredAt: timeRange(f(range)) },
    _sum: { quantity: true },
  });
  const rows = grouped.map((g) => ({ id: g.productId, qty: n(g._sum.quantity) * sign })).filter((r) => r.qty > 0);
  rows.sort((a, b) => b.qty - a.qty);
  const top = rows.slice(0, 8);
  const products = await prisma.product.findMany({
    where: { id: { in: top.map((r) => r.id) } },
    select: { id: true, code: true, name: true, stockUnit: { select: { name: true } } },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  return top.map((r) => {
    const p = byId.get(r.id);
    return { label: p ? `${p.code} ${p.name}` : r.id, value: r.qty, sub: p?.stockUnit?.name ?? undefined };
  });
}

const STOCK_STATUSES = ["DRAFT", "POSTED", "CANCELLED"] as const;

async function inventorySections({ user, range }: Ctx): Promise<DashboardSection[]> {
  const out: DashboardSection[] = [];
  if (can(user.permissions, "inventory.receipt", "view")) {
    const [docs, drafts, top] = await Promise.all([
      prisma.goodsReceipt.findMany({ where: { docDate: dayRange(f(range)) }, select: { status: true, type: true } }),
      prisma.goodsReceipt.count({ where: { status: "DRAFT" } }),
      topMovedProducts(range, ["RECEIPT", "RECEIPT_REVERSAL"], 1),
    ]);
    out.push({
      key: "receipts",
      title: "นำเข้า",
      href: "/inventory/receipts",
      kpis: [
        { label: "ใบนำเข้า", value: docs.length, hint: "ตามวันที่เอกสาร" },
        { label: "นำเข้าแล้ว", value: docs.filter((d) => d.status === "POSTED").length },
        { label: "จากใบสั่งซื้อ", value: docs.filter((d) => d.status === "POSTED" && d.type === "PURCHASE").length },
        { label: "ร่างค้างนำเข้า", value: drafts, current: true, tone: drafts ? "warning" : undefined },
      ],
      charts: [
        { title: "ใบนำเข้าตามสถานะ", rows: countBy(docs, STOCK_STATUSES, RECEIPT_STATUS_LABELS), unit: "ใบ" },
        { title: "สินค้านำเข้ามากที่สุด", rows: top, note: "จำนวนสุทธิตามหน่วยสต๊อกของสินค้า (หักใบที่ยกเลิก)" },
      ],
    });
  }
  if (can(user.permissions, "inventory.issue", "view")) {
    const [docs, drafts, top] = await Promise.all([
      prisma.goodsIssue.findMany({ where: { docDate: dayRange(f(range)) }, select: { status: true, type: true } }),
      prisma.goodsIssue.count({ where: { status: "DRAFT" } }),
      topMovedProducts(range, ["ISSUE", "ISSUE_REVERSAL"], -1),
    ]);
    const posted = docs.filter((d) => d.status === "POSTED");
    out.push({
      key: "issues",
      title: "นำออก",
      href: "/inventory/issues",
      kpis: [
        { label: "ใบนำออก", value: docs.length, hint: "ตามวันที่เอกสาร" },
        { label: "นำออกแล้ว", value: posted.length },
        { label: "ขาย", value: posted.filter((d) => d.type === "SALE").length, hint: "ใบนำออกประเภทขายที่นำออกแล้ว" },
        { label: "ร่างค้างนำออก", value: drafts, current: true, tone: drafts ? "warning" : undefined },
      ],
      charts: [
        {
          title: "ใบนำออก (นำออกแล้ว) ตามประเภท",
          rows: (["SALE", "RETURN", "SAMPLE", "OTHER"] as const).map((t) => ({ label: ISSUE_TYPE_LABELS[t], value: posted.filter((d) => d.type === t).length })),
          unit: "ใบ",
        },
        { title: "สินค้านำออกมากที่สุด", rows: top, note: "จำนวนสุทธิตามหน่วยสต๊อกของสินค้า (หักใบที่ยกเลิก)" },
      ],
    });
  }
  if (can(user.permissions, "inventory.delivery", "view")) {
    const jobs = await prisma.deliveryJob.findMany({
      where: { startAt: timeRange(f(range)) },
      select: { status: true, driver: { select: { firstName: true, lastName: true } } },
    });
    const overdue = await prisma.deliveryJob.count({ where: { status: "SCHEDULED", endAt: { lt: new Date() } } });
    out.push({
      key: "deliveries",
      title: "งานจัดส่ง",
      href: "/inventory/deliveries",
      kpis: [
        { label: "งานจัดส่ง", value: jobs.length, hint: "ตามวันที่จัดส่ง" },
        { label: "ส่งแล้ว", value: jobs.filter((j) => j.status === "DELIVERED").length },
        { label: "นัดส่ง (ยังไม่ส่ง)", value: jobs.filter((j) => j.status === "SCHEDULED").length },
        { label: "เลยกำหนดยังไม่ส่ง", value: overdue, current: true, tone: overdue ? "warning" : undefined },
      ],
      charts: [
        {
          title: "งานจัดส่งตามพนักงานส่ง",
          rows: groupTop(
            jobs.filter((j) => j.status !== "CANCELLED"),
            (j) => fullName(j.driver),
            () => 1,
            (items) => `${DELIVERY_STATUS_LABELS.DELIVERED} ${items.filter((i) => i.status === "DELIVERED").length}`,
          ),
          unit: "งาน",
          note: "ไม่นับงานที่ยกเลิก",
        },
      ],
    });
  }
  return out;
}

// ───────────── จัดซื้อ ─────────────

const PURCHASE_STATUSES = ["DRAFT", "PENDING", "APPROVED", "PARTIAL", "COMPLETED", "CANCELLED"] as const;
const APPROVED_LIKE = ["APPROVED", "PARTIAL", "COMPLETED"] as const;

async function purchaseSections({ user, range }: Ctx): Promise<DashboardSection[]> {
  const out: DashboardSection[] = [];
  const docDate = dayRange(f(range));
  if (can(user.permissions, "purchase.request", "view")) {
    const [docs, pending, toOrder] = await Promise.all([
      prisma.purchaseRequest.findMany({ where: { docDate }, select: { status: true } }),
      prisma.purchaseRequest.count({ where: { status: "PENDING" } }),
      prisma.purchaseRequest.count({ where: { status: { in: ["APPROVED", "PARTIAL"] } } }),
    ]);
    out.push({
      key: "requests",
      title: "ใบขอซื้อ",
      href: "/purchase/requests",
      kpis: [
        { label: "ใบขอซื้อ", value: docs.length, hint: "ตามวันที่ออกเอกสาร" },
        { label: "สั่งซื้อแล้ว", value: docs.filter((d) => d.status === "COMPLETED").length },
        { label: "รออนุมัติ", value: pending, current: true, tone: pending ? "warning" : undefined },
        { label: "ยังสั่งซื้อไม่ครบ", value: toOrder, current: true, hint: "อนุมัติแล้ว / สั่งซื้อแล้วบางส่วน" },
      ],
      charts: [{ title: "ใบขอซื้อตามสถานะ", rows: countBy(docs, PURCHASE_STATUSES, STATUS_LABELS.PR), unit: "ใบ" }],
    });
  }
  if (can(user.permissions, "purchase.order", "view")) {
    const [docs, pending, toReceive] = await Promise.all([
      prisma.purchaseOrder.findMany({ where: { docDate }, select: { status: true, total: true, vendor: { select: { name: true } } } }),
      prisma.purchaseOrder.count({ where: { status: "PENDING" } }),
      prisma.purchaseOrder.count({ where: { status: { in: ["APPROVED", "PARTIAL"] } } }),
    ]);
    const approved = docs.filter((d) => (APPROVED_LIKE as readonly string[]).includes(d.status));
    out.push({
      key: "orders",
      title: "ใบสั่งซื้อ",
      href: "/purchase/orders",
      kpis: [
        { label: "ใบสั่งซื้อ", value: docs.length, hint: "ตามวันที่ออกเอกสาร" },
        { label: "ยอดซื้อ (อนุมัติแล้ว)", value: sum(approved, (d) => n(d.total)), format: "money", hint: `${approved.length} ใบ รวม VAT` },
        { label: "รออนุมัติ", value: pending, current: true, tone: pending ? "warning" : undefined },
        { label: "รอรับของ", value: toReceive, current: true, hint: "อนุมัติแล้ว / นำเข้าแล้วบางส่วน" },
      ],
      charts: [
        { title: "ใบสั่งซื้อตามสถานะ", rows: countBy(docs, PURCHASE_STATUSES, STATUS_LABELS.PO), unit: "ใบ" },
        {
          title: "ยอดซื้อตามผู้ขาย (อนุมัติแล้ว)",
          rows: groupTop(approved, (d) => d.vendor.name, (d) => n(d.total), (items) => `${items.length} ใบ`),
          format: "money",
          unit: "บาท",
        },
      ],
    });
  }
  if (can(user.permissions, "purchase.return", "view")) {
    const [docs, pending] = await Promise.all([
      prisma.purchaseReturn.findMany({ where: { docDate }, select: { status: true } }),
      prisma.purchaseReturn.count({ where: { status: "PENDING" } }),
    ]);
    out.push({
      key: "returns",
      title: "ใบส่งคืน",
      href: "/purchase/returns",
      kpis: [
        { label: "ใบส่งคืน", value: docs.length, hint: "ตามวันที่ออกเอกสาร" },
        { label: "ส่งคืนแล้ว", value: docs.filter((d) => d.status === "COMPLETED").length },
        { label: "รออนุมัติ", value: pending, current: true, tone: pending ? "warning" : undefined },
      ],
      charts: [],
    });
  }
  return out;
}

// ───────────── ถอดแบบ/ติดตั้ง ─────────────

async function engineerSections({ user, range, today }: Ctx): Promise<DashboardSection[]> {
  if (!can(user.permissions, "engineer.document", "view")) return [];
  const OPEN = ENGINEER_STEPS.filter((s) => s !== "COMPLETED");
  const [docs, overdue, open] = await Promise.all([
    prisma.engineerDoc.findMany({ where: { docDate: dayRange(f(range)) }, select: { status: true, urgency: true, workTypes: true } }),
    prisma.engineerDoc.count({ where: { status: { in: [...OPEN] }, dueDate: { lt: dateOnly(today) } } }),
    prisma.engineerDoc.findMany({
      where: { status: { in: [...OPEN] } },
      select: { status: true, urgency: true, assignee: { select: { firstName: true, lastName: true } } },
    }),
  ]);
  const urgentOpen = open.filter((d) => d.urgency === "URGENT").length;
  return [
    {
      key: "engineer",
      title: "ใบถอดแบบ/ติดตั้ง",
      href: "/engineer/documents",
      kpis: [
        { label: "ใบถอดแบบ/ติดตั้ง", value: docs.length, hint: "ตามวันที่ออกเอกสาร" },
        { label: "เสร็จสิ้น", value: docs.filter((d) => d.status === "COMPLETED").length },
        { label: "งานค้างทั้งหมด", value: open.length, current: true, hint: `${URGENCY_LABELS.URGENT} ${urgentOpen} งาน` },
        { label: "เลยกำหนดส่ง", value: overdue, current: true, tone: overdue ? "warning" : undefined },
      ],
      charts: [
        { title: "ใบถอดแบบตามขั้นปัจจุบัน", rows: countBy(docs, [...ENGINEER_STEPS, "CANCELLED"] as const, ENGINEER_STATUS_LABELS), unit: "ใบ" },
        {
          title: "ประเภทงาน",
          rows: (Object.keys(WORK_TYPE_LABELS) as (keyof typeof WORK_TYPE_LABELS)[]).map((t) => ({
            label: WORK_TYPE_LABELS[t],
            value: docs.filter((d) => d.workTypes.includes(t)).length,
          })),
          unit: "ใบ",
          note: "ใบหนึ่งเลือกได้หลายประเภท",
        },
        {
          title: "งานค้างตามผู้รับผิดชอบ",
          rows: groupTop(
            open,
            (d) => fullName(d.assignee) || "ยังไม่มอบหมาย",
            () => 1,
            (items) => `${URGENCY_LABELS.URGENT} ${items.filter((i) => i.urgency === "URGENT").length}`,
          ),
          unit: "งาน",
          note: "ณ ปัจจุบัน ไม่ขึ้นกับช่วงวันที่",
        },
      ],
    },
  ];
}

const LOADERS: Record<DepartmentKey, (ctx: Ctx) => Promise<DashboardSection[]>> = {
  crm: crmSections,
  inventory: inventorySections,
  purchase: purchaseSections,
  engineer: engineerSections,
};

export function loadDepartmentDashboard(dept: DepartmentKey, user: CurrentUser, range: DateRange, today: string) {
  return LOADERS[dept]({ user, range, today });
}

// Dashboard หน้าแรกกับฐานข้อมูลจริง: query ทุกแผนกทำงานได้ และไม่มีสิทธิ์ = ไม่ได้ข้อมูล
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { adminPermissions, flagsToRow, mergePermissions } from "@/lib/rbac";
import { DEPARTMENTS, presetRange } from "@/lib/dashboard";
import { todayBangkok } from "@/lib/stock-rules";
import type { CurrentUser } from "@/lib/session";
import { loadDepartmentDashboard } from "@/server/dashboard";

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("dashboard (DB)", () => {
  const today = todayBangkok();
  const range = presetRange("year", today);
  const asUser = async (permissions: CurrentUser["permissions"]): Promise<CurrentUser> => {
    const u = await prisma.user.findFirstOrThrow({ where: { isAdmin: true } });
    return { id: u.id, email: u.email, firstName: u.firstName, lastName: u.lastName, department: null, position: null, avatarKey: null, isAdmin: false, permissions };
  };

  it("admin โหลดได้ทุกแผนก", async () => {
    const user = await asUser(adminPermissions());
    const keys: string[] = [];
    for (const d of DEPARTMENTS) {
      const sections = await loadDepartmentDashboard(d.key, user, range, today);
      expect(sections.length).toBeGreaterThan(0);
      for (const s of sections) for (const k of s.kpis) expect(k.value === null || Number.isFinite(k.value)).toBe(true);
      keys.push(...sections.map((s) => s.key));
    }
    expect(keys).toEqual(["projects", "plans", "receipts", "issues", "deliveries", "requests", "orders", "returns", "engineer"]);
  });

  it("แสดงเฉพาะส่วนที่มีสิทธิ์ดู", async () => {
    const user = await asUser(mergePermissions([flagsToRow("purchase.order", { view: true })]));
    expect((await loadDepartmentDashboard("purchase", user, range, today)).map((s) => s.key)).toEqual(["orders"]);
    expect(await loadDepartmentDashboard("engineer", user, range, today)).toEqual([]);
    expect(await loadDepartmentDashboard("crm", user, range, today)).toEqual([]);
  });
});

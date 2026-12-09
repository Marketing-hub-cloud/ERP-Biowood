import { describe, expect, it } from "vitest";
import { matchPreset, parseDashboardRange, percent, presetRange, visibleDepartments } from "@/lib/dashboard";
import { adminPermissions, flagsToRow, mergePermissions } from "@/lib/rbac";

describe("dashboard date range", () => {
  const today = "2026-03-15";

  it("ค่าเริ่มต้น = ต้นเดือนถึงวันนี้", () => {
    expect(parseDashboardRange(undefined, undefined, today)).toEqual({ from: "2026-03-01", to: "2026-03-15" });
  });

  it("ค่าไม่ถูกต้องใช้ค่าเริ่มต้น, from > to สลับให้", () => {
    expect(parseDashboardRange("15/03/2026", "x", today)).toEqual({ from: "2026-03-01", to: "2026-03-15" });
    expect(parseDashboardRange("2026-03-10", "2026-02-01", today)).toEqual({ from: "2026-02-01", to: "2026-03-10" });
    expect(parseDashboardRange("2026-03-10", undefined, today)).toEqual({ from: "2026-03-10", to: "2026-03-15" });
  });

  it("preset", () => {
    expect(presetRange("today", today)).toEqual({ from: today, to: today });
    expect(presetRange("7d", today)).toEqual({ from: "2026-03-09", to: today });
    expect(presetRange("30d", today)).toEqual({ from: "2026-02-14", to: today });
    expect(presetRange("lastMonth", today)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(presetRange("lastMonth", "2026-01-10")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(presetRange("year", today)).toEqual({ from: "2026-01-01", to: today });
    expect(matchPreset({ from: "2026-03-01", to: today }, today)).toBe("month");
    expect(matchPreset({ from: "2026-03-02", to: today }, today)).toBeNull();
  });

  it("percent", () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(1, 0)).toBeNull();
  });
});

describe("dashboard departments", () => {
  it("admin เห็นทุกแผนก", () => {
    expect(visibleDepartments(adminPermissions()).map((d) => d.key)).toEqual(["crm", "inventory", "purchase", "engineer"]);
  });

  it("เห็นเฉพาะแผนกที่มีสิทธิ์ดูอย่างน้อย 1 เมนู", () => {
    const perms = mergePermissions([flagsToRow("purchase.order", { view: true }), flagsToRow("crm.report", { view: true })]);
    expect(visibleDepartments(perms).map((d) => d.key)).toEqual(["purchase"]);
    expect(visibleDepartments({})).toEqual([]);
  });
});

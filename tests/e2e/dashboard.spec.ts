import { expect, test } from "@playwright/test";
import { ADMIN, createUserWithPerms, loginOk } from "./helpers";

test("หน้าแรก: Dashboard แยกแผนก + ตัวกรองวันที่ + เห็นเฉพาะแผนกที่มีสิทธิ์", async ({ page, browser }) => {
  await loginOk(page, ADMIN.email, ADMIN.password);
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "แผนก" });
  for (const label of ["การขาย (CRM)", "คลังสินค้า", "จัดซื้อ", "ถอดแบบ/ติดตั้ง"]) await expect(tabs.getByRole("link", { name: label })).toBeVisible();
  await expect(page.getByRole("heading", { name: "โครงการ", exact: true })).toBeVisible();

  // ปุ่มช่วงวันที่สำเร็จรูป -> URL เปลี่ยน และแท็บยังคงช่วงวันที่ไว้
  await page.getByRole("button", { name: "ปีนี้" }).click();
  await expect(page).toHaveURL(/from=\d{4}-01-01/);
  await expect(page.getByRole("button", { name: "ปีนี้" })).toHaveAttribute("aria-pressed", "true");
  await tabs.getByRole("link", { name: "จัดซื้อ" }).click();
  await expect(page).toHaveURL(/d=purchase.*from=\d{4}-01-01/);
  await expect(page.getByRole("heading", { name: "ใบสั่งซื้อ", exact: true })).toBeVisible();

  // ผู้ใช้ที่มีสิทธิ์แค่ใบสั่งซื้อ: เห็นแท็บจัดซื้อแท็บเดียว และไม่เห็นส่วนใบขอซื้อ
  const u = await createUserWithPerms(page.request, { permissions: { "purchase.order": { view: true } } });
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await loginOk(p2, u.email, u.password);
  await p2.goto("/?d=crm");
  const t2 = p2.getByRole("navigation", { name: "แผนก" });
  await expect(t2.getByRole("link")).toHaveCount(1);
  await expect(p2.getByRole("heading", { name: "ใบสั่งซื้อ", exact: true })).toBeVisible();
  await expect(p2.getByRole("heading", { name: "ใบขอซื้อ", exact: true })).toHaveCount(0);
  await ctx.close();
});

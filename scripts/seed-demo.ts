// ข้อมูลตัวอย่างสำหรับ Dashboard (dev/demo เท่านั้น) — ย้อนหลัง ~6 เดือน และเน้นเดือนปัจจุบัน
//   npm run seed:demo             สร้าง (ข้ามถ้ามีอยู่แล้ว)
//   npm run seed:demo -- --reset  ลบของเดิมแล้วสร้างใหม่ (วันที่เลื่อนตามวันนี้)
//   npm run seed:demo -- --remove ลบอย่างเดียว
// ทุกอย่างมี marker: ผู้ใช้ @demo.biowood.local, ผู้ติดต่อ/สินค้ารหัส DM-, คลัง DM-WH, เอกสารมีหมายเหตุ "[DEMO]"
// ⚠ การลบจะลบ stock movement ของเอกสารตัวอย่างด้วย (ปกติ ledger ห้ามลบ — ใช้กับข้อมูลตัวอย่างเท่านั้น)
import "dotenv/config";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { EngineerStatus, ProjectStatus, PurchaseStatus, WorkPlanStatus } from "../src/generated/prisma/client";
import { allocateDocNumber } from "../src/lib/doc-number";
import { addDays } from "../src/lib/dashboard";
import { bangkokLocalToDate } from "../src/lib/date-input";
import { haversineKm, roundKm } from "../src/lib/distance";
import { ENGINEER_STEPS } from "../src/lib/engineer-workflow";
import { calcPurchaseOrder } from "../src/lib/purchase-calc";
import { dateOnly, planSerials, todayBangkok } from "../src/lib/stock-rules";
import { postIssue, postReceipt } from "../src/lib/stock-ledger";
import type { TxClient } from "../src/lib/db";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const MARK = "[DEMO] ข้อมูลตัวอย่าง Dashboard";
const USER_DOMAIN = "@demo.biowood.local";
const TX = { maxWait: 10_000, timeout: 60_000 };

// ───────────── สุ่มแบบกำหนด seed (ผลเหมือนเดิมทุกครั้ง) ─────────────
let s = 20261209;
const rnd = () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1));
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const chance = (p: number) => rnd() < p;

const TODAY = todayBangkok();
const iso = (offset: number) => addDays(TODAY, -offset);
const day = (offset: number) => dateOnly(iso(offset));
const at = (offset: number, h: number, m = 0) => bangkokLocalToDate(`${iso(offset)}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`)!;
/** วันย้อนหลัง: ครึ่งหนึ่งอยู่ในเดือนนี้ ที่เหลือกระจาย 6 เดือน */
const dayOfMonth = Number(TODAY.slice(8, 10));
const offsetRecent = () => (chance(0.45) ? int(0, dayOfMonth - 1) : int(0, 180));

const tx = <T>(fn: (t: TxClient) => Promise<T>) => prisma.$transaction((t) => fn(t as unknown as TxClient), TX);

// ───────────── ลบ ─────────────

async function remove() {
  const users = await prisma.user.findMany({ where: { email: { endsWith: USER_DOMAIN } }, select: { id: true } });
  const userIds = users.map((u) => u.id);
  const [grs, gis, prs, pos, rts, ens] = await Promise.all([
    prisma.goodsReceipt.findMany({ where: { note: MARK }, select: { id: true } }),
    prisma.goodsIssue.findMany({ where: { note: MARK }, select: { id: true } }),
    prisma.purchaseRequest.findMany({ where: { note: MARK }, select: { id: true } }),
    prisma.purchaseOrder.findMany({ where: { note: MARK }, select: { id: true } }),
    prisma.purchaseReturn.findMany({ where: { note: MARK }, select: { id: true } }),
    prisma.engineerDoc.findMany({ where: { note: MARK }, select: { id: true } }),
  ]);
  const docIds = [grs, gis, prs, pos, rts, ens].flat().map((d) => d.id);
  await prisma.$transaction(
    async (t) => {
      await t.notification.deleteMany({ where: { docId: { in: docIds } } });
      await t.notificationDelivery.deleteMany({ where: { refId: { in: docIds } } });
      await t.auditLog.deleteMany({ where: { entityId: { in: docIds } } });
      await t.approvalAction.deleteMany({ where: { docId: { in: docIds } } });
      await t.deliveryJob.deleteMany({ where: { goodsIssueId: { in: gis.map((d) => d.id) } } });
      await t.stockMovement.deleteMany({ where: { refId: { in: [...grs, ...gis].map((d) => d.id) } } });
      await t.goodsIssue.deleteMany({ where: { id: { in: gis.map((d) => d.id) } } });
      await t.goodsReceipt.deleteMany({ where: { id: { in: grs.map((d) => d.id) } } });
      await t.purchaseReturn.deleteMany({ where: { id: { in: rts.map((d) => d.id) } } });
      await t.purchaseOrder.deleteMany({ where: { id: { in: pos.map((d) => d.id) } } });
      await t.purchaseRequest.deleteMany({ where: { id: { in: prs.map((d) => d.id) } } });
      await t.engineerDoc.deleteMany({ where: { id: { in: ens.map((d) => d.id) } } });
      await t.workPlan.deleteMany({ where: { employeeId: { in: userIds } } });
      await t.project.deleteMany({ where: { note: MARK } });
      await t.contact.deleteMany({ where: { code: { startsWith: "DM-" } } });
      await t.product.deleteMany({ where: { code: { startsWith: "DM-" } } });
      const wh = await t.stockLocation.findFirst({ where: { code: "DM-WH", parentId: null } });
      if (wh) {
        await t.stockLocation.deleteMany({ where: { parentId: wh.id } });
        await t.stockLocation.delete({ where: { id: wh.id } });
      }
      await t.user.deleteMany({ where: { id: { in: userIds } } });
    },
    { maxWait: 10_000, timeout: 120_000 },
  );
  console.log(`✔ ลบข้อมูลตัวอย่างแล้ว (เอกสาร ${docIds.length} ใบ, ผู้ใช้ ${userIds.length} คน)`);
}

// ───────────── สร้าง ─────────────

async function create() {
  const admin = await prisma.user.findFirstOrThrow({ where: { isAdmin: true }, orderBy: { createdAt: "asc" } });

  // ผู้ใช้ตัวอย่าง (ล็อกอินไม่ได้ — รหัสผ่านสุ่ม)
  const hash = await bcrypt.hash(randomBytes(24).toString("hex"), 10);
  const mkUser = (key: string, firstName: string, lastName: string, department: string, position: string) =>
    prisma.user.create({ data: { email: `${key}${USER_DOMAIN}`, passwordHash: hash, firstName, lastName, department, position } });
  const sales = [
    await mkUser("sales1", "สมชาย", "ขายเก่ง", "ขาย", "พนักงานขาย"),
    await mkUser("sales2", "วรรณา", "ใจดี", "ขาย", "พนักงานขาย"),
    await mkUser("sales3", "กิตติ", "มีชัย", "ขาย", "หัวหน้าฝ่ายขาย"),
  ];
  const engineers = [await mkUser("eng1", "ธนา", "แม่นยำ", "ถอดแบบ/ติดตั้ง", "วิศวกร"), await mkUser("eng2", "อารีย์", "ช่างดี", "ถอดแบบ/ติดตั้ง", "หัวหน้าช่าง")];
  const drivers = [await mkUser("driver1", "สมปอง", "ส่งไว", "คลังสินค้า", "พนักงานจัดส่ง"), await mkUser("driver2", "บุญมี", "ขับดี", "คลังสินค้า", "พนักงานจัดส่ง")];
  const buyer = await mkUser("buyer1", "นิภา", "รอบคอบ", "จัดซื้อ", "เจ้าหน้าที่จัดซื้อ");
  const storekeeper = await mkUser("store1", "ประเสริฐ", "เก็บดี", "คลังสินค้า", "เจ้าหน้าที่คลัง");

  // ผู้ติดต่อ
  const CUSTOMERS = [
    ["บ้านคุณอรุณี", "INDIVIDUAL"],
    ["บ้านคุณประพันธ์", "INDIVIDUAL"],
    ["บริษัท สยามคอนโด จำกัด", "JURISTIC"],
    ["บริษัท ภูผารีสอร์ท จำกัด", "JURISTIC"],
    ["บริษัท ก้าวหน้าก่อสร้าง จำกัด", "JURISTIC"],
    ["หจก. บางแสนวิลล่า", "JURISTIC"],
    ["บ้านคุณมานพ", "INDIVIDUAL"],
    ["บริษัท ดีไซน์สตูดิโอ จำกัด", "JURISTIC"],
    ["โรงแรม ริเวอร์ไซด์", "JURISTIC"],
    ["บ้านคุณสุดารัตน์", "INDIVIDUAL"],
  ] as const;
  const PROVINCES = ["กรุงเทพมหานคร", "นนทบุรี", "ปทุมธานี", "ชลบุรี", "เชียงใหม่", "ภูเก็ต"];
  const customers: { id: string; name: string }[] = [];
  for (const [i, [name, entityType]] of CUSTOMERS.entries()) {
    customers.push(
      await prisma.contact.create({
        data: { code: `DM-C${String(i + 1).padStart(2, "0")}`, isCustomer: true, entityType, name, regProvince: pick(PROVINCES), note: MARK, createdById: admin.id },
      }),
    );
  }
  const vendors: { id: string; name: string }[] = [];
  for (const [i, name] of ["บริษัท วู้ดคอมโพสิต ซัพพลาย จำกัด", "บริษัท ฟาสเทนเนอร์ไทย จำกัด", "บริษัท กรีนแมททีเรียล จำกัด"].entries()) {
    vendors.push(
      await prisma.contact.create({
        data: { code: `DM-V${String(i + 1).padStart(2, "0")}`, isVendor: true, entityType: "JURISTIC", name, regProvince: "สมุทรปราการ", note: MARK, createdById: admin.id },
      }),
    );
  }

  // คลัง + สินค้า
  const wh = await prisma.stockLocation.create({ data: { level: 0, code: "DM-WH", name: "คลังตัวอย่าง (Demo)" } });
  const bin = await prisma.stockLocation.create({ data: { parentId: wh.id, level: 1, code: "DM-A", name: "โซน A" } });
  const unit = async (name: string) => (await prisma.unit.upsert({ where: { name }, update: {}, create: { name } })).id;
  const PRODUCTS = [
    ["DM-DK-145-BR", "ไม้พื้นคอมโพสิต 145 มม. น้ำตาลเข้ม", "แผ่น", 520],
    ["DM-DK-145-GY", "ไม้พื้นคอมโพสิต 145 มม. เทา", "แผ่น", 520],
    ["DM-WL-100-TK", "ไม้ผนังคอมโพสิต 100 มม. สักทอง", "แผ่น", 410],
    ["DM-JS-50", "ตงคอมโพสิต 50×30 มม.", "เส้น", 260],
    ["DM-CLIP-SS", "คลิปยึดพื้น สแตนเลส", "กล่อง", 850],
    ["DM-END-CAP", "ฝาปิดหัวไม้", "ชิ้น", 15],
  ] as const;
  const products: { id: string; code: string; price: number }[] = [];
  for (const [code, name, u, price] of PRODUCTS) {
    products.push({ ...(await prisma.product.create({ data: { code, name, description: MARK, stockUnitId: await unit(u) } })), price });
  }

  // ───── คลัง: ยอดยกมา (ใบนำเข้าเมื่อ ~6 เดือนก่อน) ─────
  /** SN ที่นำออกได้: id, สินค้า, คงเหลือ (ติดตามในหน่วยความจำ) */
  const stock: { id: string; productId: string; left: number }[] = [];
  async function receipt(offset: number, lines: { productId: string; sn: number; per: number; orderLineId?: string }[], opts: { purchaseOrderId?: string; post?: boolean } = {}) {
    return tx(async (t) => {
      const docNo = await allocateDocNumber(t, "GR", at(offset, 9));
      const r = await t.goodsReceipt.create({
        data: {
          docNo,
          type: opts.purchaseOrderId ? "PURCHASE" : "OTHER",
          purchaseOrderId: opts.purchaseOrderId,
          docDate: day(offset),
          warehouseId: wh.id,
          lot: `LOT-${iso(offset).replaceAll("-", "")}`,
          note: MARK,
          createdById: storekeeper.id,
          createdAt: at(offset, 9),
        },
      });
      let seq = 0;
      for (const [i, l] of lines.entries()) {
        const line = await t.goodsReceiptLine.create({ data: { receiptId: r.id, lineNo: i + 1, productId: l.productId, locationId: bin.id, orderLineId: l.orderLineId } });
        if (opts.post === false) continue;
        const plan = planSerials(docNo, seq, l.sn);
        if (typeof plan === "string") throw new Error(plan);
        seq += l.sn;
        await t.stockSerial.createMany({
          data: plan.map((p) => ({ barcode: p.barcode, seq: p.seq, productId: l.productId, receiptLineId: line.id, initialQty: l.per, scannedAt: at(offset, 10), scannedById: storekeeper.id })),
        });
      }
      if (opts.post === false) return r;
      await postReceipt(t, r.id, storekeeper.id, { occurredAt: at(offset, 11) });
      return r;
    });
  }
  const opening = await receipt(180, products.map((p) => ({ productId: p.id, sn: 12, per: p.code === "DM-END-CAP" ? 500 : 60 })));
  for (const sr of await prisma.stockSerial.findMany({ where: { receiptLine: { receiptId: opening.id } } })) stock.push({ id: sr.id, productId: sr.productId, left: Number(sr.initialQty) });
  for (const o of [95, 41, 6]) await receipt(o, [{ productId: pick(products).id, sn: int(2, 5), per: 40 }]);
  await receipt(1, [{ productId: products[0].id, sn: 0, per: 0 }], { post: false }); // ร่างค้างนำเข้า

  // ───── คลัง: นำออก + งานจัดส่ง ─────
  async function issue(offset: number, type: "SALE" | "SAMPLE" | "OTHER", customer: { id: string; name: string } | null, post = true) {
    return tx(async (t) => {
      const gi = await t.goodsIssue.create({
        data: {
          docNo: await allocateDocNumber(t, "GI", at(offset, 13)),
          type,
          docDate: day(offset),
          contactId: customer?.id,
          recipientName: customer?.name ?? "ฝ่ายขาย (เบิกตัวอย่าง)",
          shippingAddress: customer ? `ไซต์งาน ${customer.name}` : null,
          note: MARK,
          createdById: storekeeper.id,
          createdAt: at(offset, 13),
        },
      });
      const used = new Set<string>();
      const count = int(1, 3);
      for (let i = 0; i < count; i++) {
        const p = pick(products);
        const sn = stock.find((x) => x.productId === p.id && x.left >= 5 && !used.has(x.id));
        if (!sn) continue;
        used.add(sn.id);
        const q = type === "SALE" ? Math.min(sn.left, int(5, 30)) : int(1, 3);
        await t.goodsIssueLine.create({ data: { issueId: gi.id, lineNo: i + 1, serialId: sn.id, productId: p.id, quantity: q } });
        if (post) sn.left -= q;
      }
      if (post && used.size) await postIssue(t, gi.id, storekeeper.id, { occurredAt: at(offset, 14) });
      return gi;
    });
  }
  const saleOffsets = [...Array.from({ length: 10 }, () => int(0, dayOfMonth - 1)), ...Array.from({ length: 16 }, () => int(dayOfMonth, 170))].sort((a, b) => b - a);
  let overdueMade = false;
  for (const o of saleOffsets) {
    const c = pick(customers);
    const gi = await issue(o, "SALE", c);
    // งานจัดส่ง: วันส่ง = วันเอกสาร +0..3 วัน
    const shipOffset = o - int(0, 3);
    const start = at(shipOffset, pick([9, 10, 13, 14]));
    const end = new Date(start.getTime() + 3 * 3600_000);
    let status: "SCHEDULED" | "DELIVERED" | "CANCELLED" = end < new Date() ? "DELIVERED" : "SCHEDULED";
    if (status === "DELIVERED" && !overdueMade && o <= 3) {
      status = "SCHEDULED"; // เลยกำหนดยังไม่ส่ง 1 งาน
      overdueMade = true;
    } else if (status === "DELIVERED" && chance(0.07)) status = "CANCELLED";
    await prisma.deliveryJob.create({
      data: {
        goodsIssueId: gi.id,
        status,
        startAt: start,
        endAt: end,
        driverId: pick(drivers).id,
        shippingAddress: `ไซต์งาน ${c.name}`,
        mapUrl: `${(13.6 + rnd() * 0.4).toFixed(5)},${(100.4 + rnd() * 0.4).toFixed(5)}`,
        deliveredAt: status === "DELIVERED" ? end : null,
        cancelledAt: status === "CANCELLED" ? start : null,
        cancelReason: status === "CANCELLED" ? "ลูกค้าเลื่อนรับของ" : null,
        createdById: storekeeper.id,
        createdAt: at(o, 15),
      },
    });
  }
  // งานจัดส่งล่วงหน้า (สัปดาห์หน้า)
  for (let i = 1; i <= 3; i++) {
    const c = pick(customers);
    const gi = await issue(0, "SALE", c);
    const start = at(-i - 1, 10);
    await prisma.deliveryJob.create({
      data: { goodsIssueId: gi.id, status: "SCHEDULED", startAt: start, endAt: new Date(start.getTime() + 4 * 3600_000), driverId: pick(drivers).id, shippingAddress: `ไซต์งาน ${c.name}`, createdById: storekeeper.id },
    });
  }
  for (const o of [int(0, dayOfMonth - 1), 33, 77, 120]) await issue(o, "SAMPLE", null);
  await issue(58, "OTHER", null);
  await issue(0, "SALE", pick(customers), false); // ร่างค้างนำออก

  // ───── CRM: โครงการ ─────
  const PROJECT_NAMES = ["งานพื้นระเบียง", "งานผนังภายนอก", "งานพื้นสระว่ายน้ำ", "งานรั้ว", "งานฝ้าชายคา", "งานพื้นทางเดิน", "งานปรับปรุงดาดฟ้า", "งานศาลา"];
  const projects: { id: string; name: string; customerId: string }[] = [];
  for (let i = 0; i < 46; i++) {
    const o = offsetRecent();
    const c = pick(customers);
    let status: ProjectStatus =
      o > 60
        ? pick(["WON", "WON", "CLOSED", "AFTERCARE", "ENGINEERING", "SHIPPING", "PAYMENT", "QUOTED", "IN_PROGRESS"] as const)
        : pick(["NEW", "NEW", "IN_PROGRESS", "IN_PROGRESS", "QUOTED", "QUOTED", "WON", "ENGINEERING"] as const);
    if (o < 3 && chance(0.6)) status = "NEW";
    const won = !["NEW", "IN_PROGRESS", "QUOTED"].includes(status);
    const probability = won ? 100 : status === "QUOTED" ? pick([50, 60, 70, 80]) : status === "IN_PROGRESS" ? pick([30, 40, 50]) : pick([10, 20, 30]);
    const value = int(8, 250) * 10_000;
    const p = await prisma.project.create({
      data: {
        name: `${pick(PROJECT_NAMES)} ${c.name}`,
        status,
        customerId: c.id,
        salesRepId: pick(sales).id,
        workDetail: pick(["ไม้พื้นคอมโพสิต 145 มม.", "ไม้ผนังสักทอง", "ตง + ไม้พื้นสีเทา", "เทียบสเปคกับไม้จริง"]),
        probability,
        value,
        expectedCloseDate: won ? day(Math.max(0, o - int(5, 30))) : day(int(-60, Math.min(o, 20))),
        warrantyStart: won && o > 30 ? day(o - 20) : null,
        warrantyEnd: won && o > 30 ? dateOnly(`${Number(iso(o - 20).slice(0, 4)) + 2}${iso(o - 20).slice(4)}`) : null,
        note: MARK,
        createdById: sales[0].id,
        createdAt: at(o, int(8, 17), int(0, 59)),
      },
    });
    projects.push({ id: p.id, name: p.name, customerId: c.id });
  }

  // ───── CRM: แผนการทำงาน + เช็คอิน GPS ─────
  const SUBJECTS = ["เยี่ยมลูกค้า", "นำเสนอสินค้า", "วัดหน้างาน", "ติดตามใบเสนอราคา", "ส่งตัวอย่างสินค้า", "ประชุมผู้รับเหมา"];
  for (let i = 0; i < 80; i++) {
    const o = chance(0.15) ? -int(1, 14) : chance(0.5) ? int(0, dayOfMonth - 1) : int(0, 75);
    const pr = pick(projects);
    const startPlan = at(o, int(8, 15), pick([0, 30]));
    const endPlan = new Date(startPlan.getTime() + int(1, 3) * 3600_000);
    let status: WorkPlanStatus = "PLANNED";
    if (o > 0) status = chance(0.82) ? "DONE" : chance(0.5) ? "CANCELLED" : "PLANNED";
    else if (o === 0) status = pick(["PLANNED", "CHECKED_IN", "DONE"] as const);
    const a = { lat: 13.65 + rnd() * 0.25, lng: 100.4 + rnd() * 0.35 };
    const b = { lat: a.lat + (rnd() - 0.5) * 0.3, lng: a.lng + (rnd() - 0.5) * 0.3 };
    const checkedIn = status === "DONE" || status === "CHECKED_IN";
    const startAt = new Date(startPlan.getTime() + int(-10, 20) * 60_000);
    const endAt = new Date(startAt.getTime() + int(40, 150) * 60_000);
    await prisma.workPlan.create({
      data: {
        subject: `${pick(SUBJECTS)} — ${pr.name}`,
        status,
        plannedStart: startPlan,
        plannedEnd: endPlan,
        employeeId: pick(sales).id,
        customerId: pr.customerId,
        projectId: pr.id,
        location: "ไซต์งานลูกค้า",
        detail: MARK,
        ...(checkedIn ? { startLat: a.lat.toFixed(6), startLng: a.lng.toFixed(6), startAccuracy: int(5, 30), startAt } : {}),
        ...(status === "DONE"
          ? { endLat: b.lat.toFixed(6), endLng: b.lng.toFixed(6), endAccuracy: int(5, 30), endAt, distanceKm: roundKm(haversineKm(a, b)), distanceSource: "haversine", completedAt: endAt }
          : {}),
        ...(status === "CANCELLED" ? { cancelledAt: startPlan, cancelReason: "ลูกค้าขอเลื่อนนัด" } : {}),
        createdById: sales[0].id,
        createdAt: at(Math.max(o, 0) + 2, 9),
      },
    });
  }

  // ───── จัดซื้อ: PR → PO → นำเข้า, ใบส่งคืน → นำออก ─────
  const vat = (lines: { quantity: number; unitPrice: number }[]) => calcPurchaseOrder({ lines, vatMode: "EXCLUSIVE" });
  async function pr(o: number, status: PurchaseStatus, lines: { productId: string; qty: number }[]) {
    return tx(async (t) =>
      t.purchaseRequest.create({
        data: {
          docNo: await allocateDocNumber(t, "PR", at(o, 9)),
          status,
          docDate: day(o),
          requiredDate: day(o - 14),
          requesterId: buyer.id,
          department: "จัดซื้อ",
          position: "เจ้าหน้าที่จัดซื้อ",
          warehouseId: wh.id,
          note: MARK,
          submittedAt: status === "DRAFT" ? null : at(o, 10),
          approvedAt: ["APPROVED", "PARTIAL", "COMPLETED"].includes(status) ? at(Math.max(o - 1, 0), 11) : null,
          cancelledAt: status === "CANCELLED" ? at(o, 15) : null,
          cancelReason: status === "CANCELLED" ? "ยกเลิกความต้องการ" : null,
          cancelledById: status === "CANCELLED" ? buyer.id : null,
          approvalRound: status === "DRAFT" ? 0 : 1,
          createdById: buyer.id,
          createdAt: at(o, 9),
          lines: { create: lines.map((l, i) => ({ lineNo: i + 1, productId: l.productId, quantity: l.qty })) },
        },
        include: { lines: true },
      }),
    );
  }
  async function po(o: number, status: PurchaseStatus, lines: { productId: string; qty: number; requestLineId?: string }[]) {
    const priced = lines.map((l) => ({ ...l, unitPrice: products.find((p) => p.id === l.productId)!.price }));
    const c = vat(priced.map((l) => ({ quantity: l.qty, unitPrice: l.unitPrice })));
    return tx(async (t) =>
      t.purchaseOrder.create({
        data: {
          docNo: await allocateDocNumber(t, "PO", at(o, 10)),
          status,
          docDate: day(o),
          deliveryDate: day(o - 7),
          vendorId: pick(vendors).id,
          paymentTerms: "เครดิต 30 วัน",
          warehouseId: wh.id,
          note: MARK,
          vatMode: "EXCLUSIVE",
          subtotal: c.subtotal,
          vatAmount: c.vatAmount,
          total: c.total,
          submittedAt: status === "DRAFT" ? null : at(o, 11),
          approvedAt: ["APPROVED", "PARTIAL", "COMPLETED"].includes(status) ? at(o, 14) : null,
          cancelledAt: status === "CANCELLED" ? at(o, 16) : null,
          cancelReason: status === "CANCELLED" ? "ผู้ขายไม่มีของ" : null,
          cancelledById: status === "CANCELLED" ? buyer.id : null,
          approvalRound: status === "DRAFT" ? 0 : 1,
          createdById: buyer.id,
          createdAt: at(o, 10),
          lines: {
            create: priced.map((l, i) => ({ lineNo: i + 1, productId: l.productId, requestLineId: l.requestLineId, quantity: l.qty, unitPrice: l.unitPrice, amount: c.lineAmounts[i] })),
          },
        },
        include: { lines: true },
      }),
    );
  }
  const randomLines = () => {
    const ps = [...products].sort(() => rnd() - 0.5).slice(0, int(1, 3));
    return ps.map((p) => ({ productId: p.id, qty: int(2, 8) * 10 }));
  };

  /** PR สั่งซื้อครบ → PO ตามสถานะที่ต้องการ (COMPLETED = รับครบ, PARTIAL = รับบางส่วน) */
  const completedOrders: Awaited<ReturnType<typeof po>>[] = [];
  const flows: [number, PurchaseStatus][] = [
    [150, "COMPLETED"], [120, "COMPLETED"], [90, "COMPLETED"], [62, "COMPLETED"], [35, "COMPLETED"],
    [int(3, dayOfMonth - 1), "COMPLETED"], [20, "PARTIAL"], [int(2, dayOfMonth - 1), "PARTIAL"], [int(1, dayOfMonth - 1), "APPROVED"],
  ];
  for (const [o, poStatus] of flows) {
    const req = await pr(o, "COMPLETED", randomLines());
    const order = await po(Math.max(o - 2, 0), poStatus, req.lines.map((l) => ({ productId: l.productId, qty: Number(l.quantity), requestLineId: l.id })));
    if (poStatus === "COMPLETED") {
      await receipt(Math.max(o - 7, 0), order.lines.map((l) => ({ productId: l.productId, sn: Number(l.quantity) / 10, per: 10, orderLineId: l.id })), { purchaseOrderId: order.id });
      completedOrders.push(order);
    } else if (poStatus === "PARTIAL") {
      const l = order.lines[0];
      await receipt(Math.max(o - 5, 0), [{ productId: l.productId, sn: 1, per: 10, orderLineId: l.id }], { purchaseOrderId: order.id });
    }
  }
  for (const o of [44, int(0, dayOfMonth - 1)]) {
    const req = await pr(o, "PARTIAL", randomLines());
    await po(Math.max(o - 1, 0), "APPROVED", req.lines.map((l) => ({ productId: l.productId, qty: Number(l.quantity) / 2, requestLineId: l.id })));
  }
  for (const [o, st] of [
    [int(0, dayOfMonth - 1), "APPROVED"], [12, "APPROVED"], [int(0, dayOfMonth - 1), "PENDING"], [int(0, dayOfMonth - 1), "PENDING"], [3, "PENDING"],
    [int(0, dayOfMonth - 1), "DRAFT"], [70, "DRAFT"], [100, "CANCELLED"],
  ] as [number, PurchaseStatus][]) await pr(o, st, randomLines());
  for (const [o, st] of [[int(0, dayOfMonth - 1), "PENDING"], [2, "PENDING"], [int(0, dayOfMonth - 1), "DRAFT"], [80, "CANCELLED"]] as [number, PurchaseStatus][]) await po(o, st, randomLines());

  // ใบส่งคืน: 1 ใบคืนแล้ว (มีใบนำออกประเภทส่งคืน) + 1 ใบรออนุมัติ
  const reason = await prisma.lookupOption.findFirst({ where: { kind: "RETURN_REASON" } });
  if (reason && completedOrders.length >= 2) {
    for (const [idx, status, o] of [[0, "COMPLETED", 110], [completedOrders.length - 1, "PENDING", 0]] as [number, PurchaseStatus, number][]) {
      const order = completedOrders[idx];
      const ol = order.lines[0];
      const rt = await tx(async (t) =>
        t.purchaseReturn.create({
          data: {
            docNo: await allocateDocNumber(t, "RT", at(o, 10)),
            status,
            docDate: day(o),
            orderId: order.id,
            vendorId: order.vendorId,
            reasonId: reason.id,
            note: MARK,
            submittedAt: at(o, 11),
            approvedAt: status === "COMPLETED" ? at(o, 14) : null,
            approvalRound: 1,
            createdById: buyer.id,
            createdAt: at(o, 10),
            lines: { create: [{ lineNo: 1, orderLineId: ol.id, productId: ol.productId, quantity: 10 }] },
          },
          include: { lines: true },
        }),
      );
      if (status === "COMPLETED") {
        const sn = await prisma.stockSerial.findFirstOrThrow({ where: { receiptLine: { orderLineId: ol.id } }, orderBy: { seq: "asc" } });
        await tx(async (t) => {
          const gi = await t.goodsIssue.create({
            data: { docNo: await allocateDocNumber(t, "GI", at(o - 1, 10)), type: "RETURN", docDate: day(o - 1), purchaseReturnId: rt.id, contactId: order.vendorId, note: MARK, createdById: storekeeper.id },
          });
          await t.goodsIssueLine.create({ data: { issueId: gi.id, lineNo: 1, serialId: sn.id, productId: sn.productId, quantity: 10, returnLineId: rt.lines[0].id } });
          await postIssue(t, gi.id, storekeeper.id, { occurredAt: at(o - 1, 11) });
        });
      }
    }
  }

  // ───── ถอดแบบ/ติดตั้ง ─────
  const WORK_TYPES = [["SURVEY"], ["SURVEY", "INSTALL"], ["INSTALL"], ["SURVEY"], ["CHANGE"], ["INSTALL", "CHANGE"]] as const;
  for (let i = 0; i < 24; i++) {
    const o = chance(0.4) ? int(0, dayOfMonth - 1) : int(0, 100);
    let status: EngineerStatus;
    if (chance(0.06)) status = "CANCELLED";
    else if (o > 45) status = chance(0.85) ? "COMPLETED" : pick(["ESTIMATE", "INSPECTION"] as const);
    else status = pick(ENGINEER_STEPS);
    const reached = status === "CANCELLED" ? int(1, 4) : ENGINEER_STEPS.indexOf(status as (typeof ENGINEER_STEPS)[number]);
    const pr2 = pick(projects);
    const eng = pick(engineers);
    const created = at(o, 9);
    // ขั้นห่างกันเฉลี่ยตามอายุเอกสาร ไม่เกินตอนนี้
    const span = Math.max(1, Math.min(o, 30)) * 24 * 3600_000;
    const stepAt = (k: number) => new Date(Math.min(Date.now() - 60_000, created.getTime() + (span * k) / Math.max(reached + 1, 1)));
    await tx(async (t) => {
      const doc = await t.engineerDoc.create({
        data: {
          docNo: await allocateDocNumber(t, "EN", created),
          status,
          docDate: day(o),
          startDate: day(o - 2),
          dueDate: day(o - int(7, 21)),
          workTypes: [...pick(WORK_TYPES)],
          workDetail: pick(["ถอดแบบพื้นระเบียง 45 ตร.ม.", "ติดตั้งผนัง 2 ด้าน", "เพิ่มพื้นที่ทางเดิน", "ถอดแบบรั้วรอบบ้าน"]),
          projectName: pr2.name,
          projectId: pr2.id,
          customerId: pr2.customerId,
          urgency: chance(0.25) ? "URGENT" : "NORMAL",
          siteAddress: "ไซต์งานลูกค้า",
          addressLabel: "ที่อยู่จดทะเบียน",
          assigneeId: reached >= ENGINEER_STEPS.indexOf("ASSIGNED") ? eng.id : null,
          note: MARK,
          completedAt: status === "COMPLETED" ? stepAt(reached) : null,
          cancelledAt: status === "CANCELLED" ? stepAt(reached + 1) : null,
          cancelledById: status === "CANCELLED" ? eng.id : null,
          cancelReason: status === "CANCELLED" ? "ลูกค้ายกเลิกงาน" : null,
          createdById: pick(sales).id,
          createdAt: created,
          participants: { create: [{ userId: eng.id }, { userId: sales[0].id }] },
        },
      });
      const logs = [];
      for (let k = 0; k <= reached; k++)
        logs.push({ docId: doc.id, fromStatus: k ? ENGINEER_STEPS[k - 1] : null, toStatus: ENGINEER_STEPS[k], actorId: k >= 4 ? eng.id : admin.id, createdAt: stepAt(k) });
      if (status === "CANCELLED") logs.push({ docId: doc.id, fromStatus: ENGINEER_STEPS[reached], toStatus: "CANCELLED" as const, actorId: eng.id, comment: "ลูกค้ายกเลิกงาน", createdAt: stepAt(reached + 1) });
      await t.engineerStepLog.createMany({ data: logs });
      if (reached >= ENGINEER_STEPS.indexOf("ESTIMATE"))
        await t.engineerEstimateLine.createMany({ data: products.slice(0, 3).map((p, k) => ({ docId: doc.id, lineNo: k + 1, productId: p.id, quantity: int(20, 120) })) });
    });
  }

  // กันไว้: ไม่ให้มีการแจ้งเตือน/คิว LINE จากข้อมูลตัวอย่าง
  const where = { where: { note: MARK }, select: { id: true } };
  const ids = [
    ...(await prisma.purchaseRequest.findMany(where)),
    ...(await prisma.purchaseOrder.findMany(where)),
    ...(await prisma.purchaseReturn.findMany(where)),
  ].map((d) => d.id);
  await prisma.notification.deleteMany({ where: { docId: { in: ids } } });
  await prisma.notificationDelivery.deleteMany({ where: { refId: { in: ids } } });

  console.log("✔ สร้างข้อมูลตัวอย่าง Dashboard แล้ว");
  const counts = {
    โครงการ: await prisma.project.count({ where: { note: MARK } }),
    แผนการทำงาน: await prisma.workPlan.count({ where: { detail: MARK } }),
    ใบนำเข้า: await prisma.goodsReceipt.count({ where: { note: MARK } }),
    ใบนำออก: await prisma.goodsIssue.count({ where: { note: MARK } }),
    งานจัดส่ง: await prisma.deliveryJob.count({ where: { goodsIssue: { note: MARK } } }),
    ใบขอซื้อ: await prisma.purchaseRequest.count({ where: { note: MARK } }),
    ใบสั่งซื้อ: await prisma.purchaseOrder.count({ where: { note: MARK } }),
    ใบส่งคืน: await prisma.purchaseReturn.count({ where: { note: MARK } }),
    ใบถอดแบบ: await prisma.engineerDoc.count({ where: { note: MARK } }),
  };
  console.table(counts);
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.SEED_SAMPLE_DATA === "false") throw new Error("ห้ามรันข้อมูลตัวอย่างบน production (SEED_SAMPLE_DATA=false)");
  const args = process.argv.slice(2);
  const exists = (await prisma.user.count({ where: { email: { endsWith: USER_DOMAIN } } })) > 0;
  if (args.includes("--remove") || args.includes("--reset")) {
    if (exists) await remove();
    if (args.includes("--remove")) return;
  } else if (exists) {
    console.log("• มีข้อมูลตัวอย่างอยู่แล้ว — ใช้ --reset เพื่อสร้างใหม่ หรือ --remove เพื่อลบ");
    return;
  }
  await create();
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

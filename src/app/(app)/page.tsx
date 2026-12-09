import Link from "next/link";
import { requireUser } from "@/lib/session";
import { parseDashboardRange, visibleDepartments } from "@/lib/dashboard";
import { formatDate } from "@/lib/format";
import { todayBangkok } from "@/lib/stock-rules";
import { cn } from "@/lib/utils";
import { loadDepartmentDashboard } from "@/server/dashboard";
import { DashboardFilter } from "@/components/dashboard/dashboard-filter";
import { DashboardSectionView } from "@/components/dashboard/dashboard-section";

/** หน้าแรก: Dashboard แยกตามแผนก (แท็บ ?d=) + ตัวกรองช่วงวันที่ (?from=&to=) — เห็นเฉพาะแผนก/ส่วนที่มีสิทธิ์ "ดู" */
export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const today = todayBangkok();
  const range = parseDashboardRange(sp.from, sp.to, today);
  const depts = visibleDepartments(user.permissions);
  const dept = depts.find((d) => d.key === sp.d) ?? depts[0];
  const sections = dept ? await loadDepartmentDashboard(dept.key, user, range, today) : [];

  const tabHref = (key: string) => `/?${new URLSearchParams({ d: key, from: range.from, to: range.to }).toString()}`;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">สวัสดี คุณ{user.firstName}</h1>
        <p className="text-sm text-muted-foreground">
          ภาพรวมตั้งแต่ {formatDate(`${range.from}T00:00:00Z`)} ถึง {formatDate(`${range.to}T00:00:00Z`)}
        </p>
      </div>

      {!dept ? (
        <p className="rounded-lg border bg-card p-6 text-center text-sm text-muted-foreground">
          ยังไม่มีสิทธิ์ดู Dashboard ของแผนกใด — เลือกเมนูที่ต้องการจากแถบด้านซ้าย
        </p>
      ) : (
        <>
          <DashboardFilter key={`${range.from}_${range.to}`} range={range} today={today} />
          <nav aria-label="แผนก" className="flex gap-1 overflow-x-auto border-b">
            {depts.map((d) => (
              <Link
                key={d.key}
                href={tabHref(d.key)}
                aria-current={d.key === dept.key ? "page" : undefined}
                className={cn(
                  "-mb-px shrink-0 border-b-2 border-transparent px-4 py-2 text-sm text-muted-foreground hover:text-foreground",
                  d.key === dept.key && "border-primary font-medium text-primary hover:text-primary",
                )}
              >
                {d.label}
              </Link>
            ))}
          </nav>
          <div className="space-y-8">
            {sections.map((s) => (
              <DashboardSectionView key={s.key} section={s} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

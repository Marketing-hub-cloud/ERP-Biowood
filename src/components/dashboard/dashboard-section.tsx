import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BarChart, DashboardSection, Kpi } from "@/server/dashboard";

function formatValue(v: number | null, format: Kpi["format"] | BarChart["format"]): string {
  if (v === null) return "–";
  switch (format) {
    case "money":
      return formatNumber(v, 2);
    case "percent":
      return `${formatNumber(v)}%`;
    case "km":
      return `${formatNumber(v, 1)} กม.`;
    default:
      return formatNumber(v);
  }
}

function KpiTile({ kpi }: { kpi: Kpi }) {
  return (
    <div className={cn("rounded-lg border bg-card p-3", kpi.tone === "warning" && "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30")}>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <span>{kpi.label}</span>
        {kpi.current && (
          <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1 text-[10px]" title="ค่าปัจจุบัน ไม่ขึ้นกับช่วงวันที่">
            <Clock className="size-3" aria-hidden />
            ปัจจุบัน
          </span>
        )}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{formatValue(kpi.value, kpi.format)}</div>
      {kpi.hint && <div className="mt-0.5 text-xs text-muted-foreground">{kpi.hint}</div>}
    </div>
  );
}

/** กราฟแท่งแนวนอนชุดเดียว (สีหลักของระบบ) — ชื่ออยู่ซ้าย ค่าอยู่ขวาเป็นตัวหนังสือ จึงอ่านได้โดยไม่พึ่งสี */
function Bars({ chart }: { chart: BarChart }) {
  const max = Math.max(0, ...chart.rows.map((r) => r.value));
  const empty = chart.rows.length === 0 || max === 0;
  return (
    <div className="rounded-lg border bg-card p-3">
      <h4 className="text-sm font-medium">{chart.title}</h4>
      {chart.note && <p className="text-xs text-muted-foreground">{chart.note}</p>}
      {empty ? (
        <p className="py-6 text-center text-sm text-muted-foreground">ไม่มีข้อมูลในช่วงวันที่นี้</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {chart.rows.map((r, i) => {
            // ไม่มีหน่วยของกราฟ = ใช้ sub เป็นหน่วยของแถว (เช่น หน่วยสต๊อกของสินค้า)
            const unit = chart.unit ?? r.sub;
            const extra = chart.unit ? r.sub : undefined;
            const main = `${formatValue(r.value, chart.format)}${unit && chart.format !== "km" ? ` ${unit}` : ""}`;
            return (
              <li key={i} className="group" title={`${r.label}: ${main}${extra ? ` (${extra})` : ""}`}>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate">{r.label}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    <span className="font-medium text-foreground">{main}</span>
                    {extra && <span> · {extra}</span>}
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-muted">
                  <div
                    className="h-2 rounded-full bg-primary transition-[width] group-hover:bg-primary/80"
                    style={{ width: `${r.value > 0 ? Math.max(2, (r.value / max) * 100) : 0}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function DashboardSectionView({ section }: { section: DashboardSection }) {
  return (
    <section className="space-y-3" aria-labelledby={`dash-${section.key}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 id={`dash-${section.key}`} className="text-base font-semibold">
          {section.title}
        </h3>
        <Link href={section.href} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
          ดูทั้งหมด <ArrowRight className="size-4" />
        </Link>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-3">
        {section.kpis.map((k) => (
          <KpiTile key={k.label} kpi={k} />
        ))}
      </div>
      {section.charts.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {section.charts.map((c) => (
            <Bars key={c.title} chart={c} />
          ))}
        </div>
      )}
    </section>
  );
}

"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/date-field";
import { RANGE_PRESETS, matchPreset, presetRange, type DateRange } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

/** ตัวกรองช่วงวันที่ของ dashboard — เก็บใน URL (?from=&to=) เพื่อแชร์ลิงก์/รีเฟรชได้ */
export function DashboardFilter({ range, today }: { range: DateRange; today: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const active = matchPreset(range, today);

  function apply(r: DateRange) {
    setFrom(r.from);
    setTo(r.to);
    const q = new URLSearchParams(params.toString());
    q.set("from", r.from);
    q.set("to", r.to);
    startTransition(() => router.push(`${pathname}?${q.toString()}`, { scroll: false }));
  }

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap gap-1" role="group" aria-label="ช่วงวันที่สำเร็จรูป">
        {RANGE_PRESETS.map((p) => (
          <Button
            key={p.key}
            type="button"
            size="sm"
            variant={active === p.key ? "default" : "outline"}
            aria-pressed={active === p.key}
            onClick={() => apply(presetRange(p.key, today))}
          >
            {p.label}
          </Button>
        ))}
      </div>
      <form
        className="ml-auto flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (from && to) apply(from <= to ? { from, to } : { from: to, to: from });
        }}
      >
        <label className="grid gap-1 text-xs text-muted-foreground">
          ตั้งแต่วันที่
          <DateField value={from} onChange={setFrom} aria-label="ตั้งแต่วันที่" className="w-40" />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          ถึงวันที่
          <DateField value={to} onChange={setTo} aria-label="ถึงวันที่" className="w-40" />
        </label>
        <Button type="submit" size="sm" disabled={!from || !to || pending} className={cn("h-9")}>
          {pending && <Loader2 className="animate-spin" />}
          แสดงผล
        </Button>
      </form>
    </div>
  );
}

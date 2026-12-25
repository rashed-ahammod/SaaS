"use client";
/**
 * Where this month's payroll stands (reshape plan W4).
 *
 * Two halves, deliberately told apart. The checklist is computed by code -- is
 * attendance locked, how many flags are open, is there a payment file -- and is
 * shown as plain ticks. The sentences below it are the assistant's, marked as
 * such. An Admin deciding whether to pay 36 people has to be able to see which
 * of the two they are reading.
 *
 * The panel asks rather than loading on its own: the answer is a model call,
 * and a portal page that spends one every time somebody opens Payroll is a
 * page that spends a company's quota on being visited. When the feature is off
 * the panel is not shown at all -- the same state is on the payroll and
 * attendance screens, where it has always been.
 */
import { useState } from "react";
import { Panel, useAction } from "@/components/portal/kit";
import { Button, Field, Icon, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { dhakaToday, formatMonth, formatTaka, num } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Stage =
  | "month_not_over"
  | "attendance_open"
  | "payroll_not_started"
  | "flags_open"
  | "awaiting_verification"
  | "awaiting_approval"
  | "payment_file_due"
  | "done";

interface MonthAnswer {
  period: string;
  summary: string;
  facts: {
    monthOver: boolean;
    attendanceLocked: boolean;
    missingPunchDays: number;
    pendingAdjustments: number;
    run: {
      exists: boolean;
      state: string | null;
      headcount: number;
      totalNet: string | null;
    };
    flagsOpen: number;
    flagsExplained: number;
    paymentFiles: number;
    stage: Stage;
    nextStep: string;
  };
}

/** The months an Admin would ask about: this one and the five before it. */
function recentMonths(): string[] {
  const [y, m] = dhakaToday().split("-").map(Number);
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(y!, m! - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export function MonthChecklist({ companyId }: { companyId: string }) {
  const { t, lang } = useI18n();
  const months = recentMonths();
  // last month by default: the one an Admin is usually closing
  const [period, setPeriod] = useState(months[1] ?? months[0]!);
  const [answer, setAnswer] = useState<MonthAnswer | null>(null);
  const ask = useAction();

  async function load(forPeriod: string) {
    const got = await ask.run(() =>
      api.post<MonthAnswer>(
        `/ai/companies/${companyId}/month-checklist?period=${forPeriod}`,
      ),
    );
    if (got) setAnswer(got);
  }

  const f = answer?.facts;
  const ticks: Array<{ label: string; done: boolean; note?: string }> = f
    ? [
        { label: t("p.month.ended"), done: f.monthOver },
        {
          label: t("p.month.locked"),
          done: f.attendanceLocked,
          note:
            f.missingPunchDays > 0
              ? t("p.month.missingPunches", {
                  n: num(f.missingPunchDays, lang),
                })
              : undefined,
        },
        {
          label: t("p.month.calculated"),
          done: f.run.exists,
          note: f.run.totalNet
            ? `${num(f.run.headcount, lang)} · ${formatTaka(f.run.totalNet, lang)}`
            : undefined,
        },
        {
          label: t("p.month.flagsCleared"),
          done: f.run.exists && f.flagsOpen === 0,
          note:
            f.flagsOpen > 0
              ? t("p.month.flagsOpen", { n: num(f.flagsOpen, lang) })
              : undefined,
        },
        {
          label: t("p.month.approved"),
          done: f.run.state === "approved",
        },
        { label: t("p.month.paid"), done: f.paymentFiles > 0 },
      ]
    : [];

  return (
    <Panel title={t("p.month.title")}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("p.month.period")}>
          <Select
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value);
              setAnswer(null);
            }}
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonth(m, lang)}
              </option>
            ))}
          </Select>
        </Field>
        <Button busy={ask.busy} onClick={() => load(period)}>
          {answer ? t("p.month.again") : t("p.month.ask")}
        </Button>
      </div>

      {ask.error && (
        <p className="mt-3 text-sm text-slate-600">{t("p.month.unavailable")}</p>
      )}

      {f && (
        <>
          <ul className="mt-4 space-y-1.5">
            {ticks.map((tick) => (
              <li key={tick.label} className="flex items-center gap-2 text-sm">
                <Icon
                  name={tick.done ? "check" : "x"}
                  className={`h-4 w-4 shrink-0 ${
                    tick.done ? "text-emerald-600" : "text-slate-300"
                  }`}
                />
                <span className={tick.done ? "text-slate-900" : "text-slate-500"}>
                  {tick.label}
                </span>
                {tick.note && (
                  <span className="text-xs text-amber-700">{tick.note}</span>
                )}
              </li>
            ))}
          </ul>

          <div className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 p-3">
            <Icon
              name="sparkle"
              className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
            />
            <p className="text-sm text-slate-700 italic">{answer.summary}</p>
          </div>
        </>
      )}
    </Panel>
  );
}

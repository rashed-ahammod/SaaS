"use client";
/**
 * How far this company's setup has got (reshape plan W5).
 *
 * The screen used to show thirteen boxes in two columns. Every one of them is a
 * real question with a real answer, and someone finishing a setup wants all
 * thirteen -- but someone who has just signed up reads thirteen unticked boxes
 * as thirteen obstacles, when they are four jobs, two of which are already done
 * for anyone who joined by uploading their staff list.
 *
 * So the four jobs are the screen, and the thirteen steps are behind a word.
 * Nothing is hidden that was not already a click away: each job links to the
 * step still to be done, which is where the old list sent you anyway.
 *
 * Gate 1 is shown apart from the four. Three months of payroll run beside the
 * company's old method is the bar for trusting this with real salaries, not the
 * bar for having set the company up, and a company that has done everything
 * else should not be told it is unfinished.
 */
import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/ui";
import { num } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { PortalOverview } from "@/lib/portal-types";

type Setup = PortalOverview["setup"];

/** A tick, a ring, or the ring with a count inside it. */
function Mark({ done }: { done: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
        done
          ? "bg-emerald-600 text-white"
          : "border border-slate-300 text-slate-400"
      }`}
    >
      {done ? "✓" : ""}
    </span>
  );
}

export function SetupChecklist({ setup }: { setup: Setup }) {
  const { t, lang } = useI18n();
  const [showSteps, setShowSteps] = useState(false);

  const jobs = setup.milestones.filter((m) => m.key !== "goLive");
  const goLive = setup.milestones.find((m) => m.key === "goLive");
  const jobsDone = jobs.filter((j) => j.done).length;

  return (
    <>
      <p className="mb-3 text-sm text-slate-500">
        {setup.ready
          ? t("p.home.setupReady")
          : t("p.home.setupJobs", {
              done: num(jobsDone, lang),
              total: num(jobs.length, lang),
            })}
      </p>

      {jobs.length > 0 && (
        <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-emerald-600 transition-[width]"
            style={{ width: `${Math.round((jobsDone / jobs.length) * 100)}%` }}
          />
        </div>
      )}

      <ol className="grid gap-1">
        {jobs.map((job) => (
          <li key={job.key}>
            <Link
              href={job.href}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-slate-50"
            >
              <Mark done={job.done} />
              <span
                className={
                  job.done ? "text-slate-500" : "font-medium text-slate-800"
                }
              >
                {t(`p.home.milestone.${job.key}`)}
              </span>
              {!job.done && job.total > 1 && (
                <span className="text-xs text-slate-400 tabular-nums">
                  {t("p.home.milestone.part", {
                    done: num(job.doneCount, lang),
                    total: num(job.total, lang),
                  })}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ol>

      {/* Gate 1: after the four, and never counted among them. */}
      {goLive && (
        <Link
          href={goLive.href}
          className="mt-2 flex items-center gap-2 rounded-lg border-t border-slate-100 px-2 pt-3 pb-1.5 text-sm hover:bg-slate-50"
        >
          <Mark done={goLive.done} />
          <span className={goLive.done ? "text-slate-500" : "text-slate-700"}>
            {t("p.home.milestone.goLive")}
          </span>
          <span className="text-xs text-slate-400">
            {t("p.home.milestone.goLiveWhy")}
          </span>
        </Link>
      )}

      <button
        type="button"
        onClick={() => setShowSteps((open) => !open)}
        className="mt-3 flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700"
      >
        {/* the set has no chevron-down; turning this one is the same picture */}
        <Icon
          name="chevron-right"
          className={`h-3.5 w-3.5 transition-transform ${showSteps ? "rotate-90" : ""}`}
        />
        {showSteps
          ? t("p.home.setupHideSteps")
          : t("p.home.setupShowSteps", { n: num(setup.total, lang) })}
      </button>

      {showSteps && (
        <ul className="mt-2 grid gap-1 border-t border-slate-100 pt-2 sm:grid-cols-2">
          {setup.steps.map((step) => (
            <li key={step.key}>
              <Link
                href={step.href}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50"
              >
                <Mark done={step.done} />
                <span
                  className={
                    step.done
                      ? "text-slate-500"
                      : "font-medium text-slate-800"
                  }
                >
                  {t(`p.home.setup.${step.key}`)}
                </span>
                {!step.done && step.key === "salaries" && step.count > 0 && (
                  <span className="text-xs text-amber-700">
                    {t("p.home.setup.missing", { n: num(step.count, lang) })}
                  </span>
                )}
                {step.done && step.count > 0 && (
                  <span className="text-xs text-slate-400 tabular-nums">
                    {num(step.count, lang)}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

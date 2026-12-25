"use client";
/**
 * The one-line brief beside an inbox item (reshape plan W4).
 *
 * Three rules this component exists to keep.
 *
 * It never gets in the way. A brief that fails -- the feature is off, the
 * quota is spent, the model is slow -- renders nothing at all. The inbox is
 * what it has always been without it, and a row of error messages beside
 * requests a manager has to decide today would be worse than silence.
 *
 * It is advisory, and says so. The line is marked as written by the assistant
 * and is never styled like the request's own data, because a manager must be
 * able to tell at a glance which words came from the ledger and which from a
 * model.
 *
 * It costs what it says it costs. One brief is one model call, so only the
 * first few items of a long inbox fetch on their own; the rest ask. A manager
 * with six requests waiting sees six lines, and a manager with sixty does not
 * silently spend sixty calls on a page load.
 */
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { Icon } from "@/components/ui";

/** How many briefs an inbox fetches without being asked. */
export const BRIEFS_FETCHED_AUTOMATICALLY = 8;

interface BriefAnswer {
  requestId: string;
  brief: string;
  reused: boolean;
}

export function ApprovalBrief({
  requestId,
  auto,
}: {
  requestId: string;
  /** Fetch on mount; otherwise wait to be asked. */
  auto: boolean;
}) {
  const { t } = useI18n();
  const [brief, setBrief] = useState<string | null>(null);
  /** An automatic brief is already on its way when the row first renders. */
  const [busy, setBusy] = useState(auto);
  /** Asked and got nothing: stay quiet rather than ask again on every render. */
  const [gaveUp, setGaveUp] = useState(false);

  // Nothing here touches state before the request is in flight: an effect that
  // sets state synchronously makes React render the row twice for no reason,
  // so the pending state is seeded above instead.
  const load = useCallback(async () => {
    try {
      const answer = await api.post<BriefAnswer>(
        `/ai/approvals/${requestId}/brief`,
      );
      setBrief(answer.brief);
    } catch {
      setGaveUp(true);
    } finally {
      setBusy(false);
    }
  }, [requestId]);

  /** The manager asked for this one, so it starts pending here. */
  const ask = useCallback(() => {
    setBusy(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one brief per row, fetched once the row exists
    void load();
  }, [auto, load]);

  if (gaveUp) return null;

  if (brief)
    return (
      <p className="mt-1.5 flex items-start gap-1.5 text-sm text-slate-600 italic">
        <Icon name="sparkle" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
        <span>{brief}</span>
      </p>
    );

  if (busy)
    return (
      <p className="mt-1.5 h-4 w-2/3 animate-pulse rounded bg-slate-100" />
    );

  if (auto) return null;

  return (
    <button
      type="button"
      className="mt-1.5 text-sm font-medium text-slate-500 underline"
      onClick={(e) => {
        // the row is a link to the request; asking for the line is not opening it
        e.preventDefault();
        e.stopPropagation();
        ask();
      }}
    >
      {t("appr.brief.ask")}
    </button>
  );
}

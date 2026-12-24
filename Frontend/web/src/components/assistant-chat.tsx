"use client";
/**
 * The assistant conversation (WP11, reshaped in W1): questions about company
 * policy and the user's own leave, attendance and pay — and work it draws up
 * for the user to confirm.
 *
 * Used on the home screen and on the assistant screen, so there is one chat
 * rather than two that drift apart.
 *
 * The rule the proposal card exists to keep visible: the assistant never saves
 * anything. When it has prepared something, the card says what it is, says
 * plainly that nothing has been submitted, and the user taps Confirm — which
 * posts to the ordinary endpoint, with the ordinary permission check and the
 * ordinary approval chain behind it. Edit opens the normal form instead, filled
 * in with what the assistant worked out.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Card,
  ErrorBox,
  Spinner,
  TextArea,
} from "@/components/ui";
import { api, type ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { AiProposal, AssistantAnswer } from "@/lib/types";

interface Turn {
  question: string;
  answer?: AssistantAnswer;
  error?: ApiError;
  feedback?: "helpful" | "not_helpful";
  /** Set once the user has confirmed this turn's proposal, so it cannot be sent twice. */
  confirmed?: boolean;
}

/** Earlier turns sent with a question, so follow-ups make sense (the API takes up to 6). */
function historyOf(turns: Turn[]) {
  return turns
    .filter((t) => t.answer)
    .slice(-3)
    .flatMap((t) => [
      { role: "user" as const, text: t.question },
      { role: "assistant" as const, text: t.answer!.answer },
    ]);
}

export function AssistantChat({ showExamples = true }: { showExamples?: boolean }) {
  const { t } = useI18n();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  // block body on purpose: newer browsers return a Promise from scrollIntoView, which must not become the effect's cleanup
  useEffect(() => {
    if (turns.length) end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, busy]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setQuestion("");
    const history = historyOf(turns);
    setTurns((all) => [...all, { question: q }]);
    try {
      const answer = await api.post<AssistantAnswer>("/ai/assistant", {
        question: q,
        history,
      });
      setTurns((all) =>
        all.map((turn, i) => (i === all.length - 1 ? { ...turn, answer } : turn)),
      );
    } catch (error) {
      setTurns((all) =>
        all.map((turn, i) =>
          i === all.length - 1 ? { ...turn, error: error as ApiError } : turn,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function rate(index: number, action: "helpful" | "not_helpful") {
    const turn = turns[index];
    if (!turn.answer || turn.feedback) return;
    setTurns((all) =>
      all.map((x, i) => (i === index ? { ...x, feedback: action } : x)),
    );
    await api
      .post(`/ai/interactions/${turn.answer.interactionId}/feedback`, { action })
      .catch(() => undefined);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void ask(question);
  }

  return (
    <div className="flex flex-col">
      {showExamples && turns.length === 0 && (
        <Card className="mb-3">
          <p className="text-slate-700">{t("ai.intro")}</p>
          <div className="mt-3 flex flex-col gap-2">
            {(["ai.example1", "ai.example2", "ai.example3"] as const).map((k) => (
              <button
                key={k}
                onClick={() => ask(t(k))}
                className="min-h-11 rounded-xl bg-emerald-50 px-3 py-2 text-left text-emerald-900 ring-1 ring-emerald-200 active:bg-emerald-100"
              >
                {t(k)}
              </button>
            ))}
          </div>
        </Card>
      )}

      <ol className="space-y-3" aria-live="polite">
        {turns.map((turn, i) => (
          <li key={i} className="space-y-2">
            <p className="ml-10 rounded-2xl rounded-br-sm bg-emerald-700 px-3 py-2 text-white">
              {turn.question}
            </p>
            {turn.error ? (
              <ErrorBox error={turn.error} />
            ) : turn.answer ? (
              <div className="mr-6 space-y-2">
                <div className="rounded-2xl rounded-bl-sm bg-white px-3 py-2 shadow-sm ring-1 ring-slate-200">
                  <p className="whitespace-pre-line text-slate-900">
                    {turn.answer.answer}
                  </p>
                  {turn.answer.sources.length > 0 && (
                    <p className="mt-2 text-xs text-slate-500">
                      {t("ai.sources")}:{" "}
                      {turn.answer.sources
                        .slice(0, 2)
                        .map((s) => [s.title, s.heading].filter(Boolean).join(" — "))
                        .join("; ")}
                    </p>
                  )}
                  <div className="mt-2 flex gap-2">
                    {turn.feedback ? (
                      <span className="text-xs text-slate-500">{t("ai.thanks")}</span>
                    ) : (
                      <>
                        <Button
                          variant="ghost"
                          className="min-h-9 px-2 text-sm"
                          onClick={() => rate(i, "helpful")}
                        >
                          👍 {t("ai.helpful")}
                        </Button>
                        <Button
                          variant="ghost"
                          className="min-h-9 px-2 text-sm"
                          onClick={() => rate(i, "not_helpful")}
                        >
                          👎 {t("ai.notHelpful")}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {turn.answer.proposal && (
                  <ProposalCard
                    proposal={turn.answer.proposal}
                    confirmed={!!turn.confirmed}
                    onConfirmed={() =>
                      setTurns((all) =>
                        all.map((x, j) => (j === i ? { ...x, confirmed: true } : x)),
                      )
                    }
                  />
                )}
              </div>
            ) : (
              <p className="flex items-center gap-2 text-slate-500" role="status">
                <Spinner small /> {t("ai.thinking")}
              </p>
            )}
          </li>
        ))}
      </ol>
      <div ref={end} />

      <form onSubmit={submit} className="mt-4 rounded-2xl bg-slate-50 pt-2">
        <label className="sr-only" htmlFor="question">
          {t("ai.placeholder")}
        </label>
        <TextArea
          id="question"
          rows={2}
          maxLength={1000}
          value={question}
          placeholder={t("ai.placeholder")}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(question);
            }
          }}
        />
        <Button
          type="submit"
          busy={busy}
          disabled={!question.trim()}
          className="mt-2 w-full"
        >
          {t("ai.send")}
        </Button>
        <p className="mt-2 text-center text-xs text-slate-500">
          {t("ai.disclaimer")}
        </p>
      </form>
    </div>
  );
}

/** Where a confirmed proposal of each kind is posted, and where the user follows it afterwards. */
const DESTINATION = {
  leave_request: { follow: "/leave", done: "ai.proposal.confirmed" },
  expense_claim: { follow: "/claims", done: "ai.proposal.confirmedClaim" },
} as const;

function ProposalCard({
  proposal,
  confirmed,
  onConfirmed,
}: {
  proposal: AiProposal;
  confirmed: boolean;
  onConfirmed: () => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function confirm() {
    if (busy || confirmed) return;
    setBusy(true);
    setError(null);
    try {
      if (proposal.kind === "leave_request") {
        // the payload carries who it is for; the rest is the endpoint's own body
        const { employeeId, ...body } = proposal.payload as {
          employeeId: string;
        } & Record<string, unknown>;
        await api.post(`/employees/${employeeId}/leave-requests`, body);
      } else {
        await api.post("/me/expense-claims", proposal.payload);
      }
      onConfirmed();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }

  /** Edit opens the ordinary form with what the assistant worked out already in it. */
  function edit() {
    if (proposal.kind !== "leave_request") {
      router.push("/claims");
      return;
    }
    const p = proposal.payload as Record<string, string>;
    const query = new URLSearchParams({
      type: p.leaveTypeId,
      from: p.fromDate,
      to: p.toDate,
      ...(p.halfDay ? { half: p.halfDay } : {}),
      ...(p.reason ? { reason: p.reason } : {}),
    });
    router.push(`/leave/apply?${query.toString()}`);
  }

  if (confirmed)
    return (
      <Alert kind="success">{t(DESTINATION[proposal.kind].done)}</Alert>
    );

  return (
    <Card className="border-emerald-300 bg-emerald-50/60 ring-1 ring-emerald-200">
      <p className="text-sm font-semibold tracking-wide text-emerald-900 uppercase">
        {t(`ai.proposal.${proposal.kind}`)}
      </p>
      <p className="mt-1 text-slate-900">{proposal.summary}</p>
      <p className="mt-1 text-xs text-slate-600">{t("ai.proposal.notSaved")}</p>
      {error && <ErrorBox error={error} />}
      <div className="mt-3 flex gap-2">
        <Button className="flex-1" busy={busy} onClick={confirm}>
          {t("ai.proposal.confirm")}
        </Button>
        <Button variant="secondary" className="flex-1" onClick={edit}>
          {t("ai.proposal.edit")}
        </Button>
      </div>
    </Card>
  );
}

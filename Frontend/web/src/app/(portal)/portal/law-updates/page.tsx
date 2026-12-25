"use client";
/**
 * Law updates (reshape plan W2): the Admin decides whether to start using a new
 * rule pack, having been shown exactly what it changes and what it would cost.
 *
 * The order on the screen is the order of the decision, and it matters:
 *   1. the diff      -- which rules changed, from what to what  (computed)
 *   2. the impact    -- replayed over the last payroll paid     (computed)
 *   3. the words     -- what that means, in a sentence or two   (the model)
 *   4. Accept        -- the ordinary POST /rule-packs/:id/accept
 *
 * The figures come first and the explanation last, because the figures are the
 * evidence. The model is never asked what a change costs; it is given the
 * numbers and asked to put them into words, and the explanation is optional --
 * everything needed to decide is on the screen before it is asked for.
 */
import { useState } from "react";
import {
  ActionMessage,
  PageHeader,
  Panel,
  Stat,
  Table,
  useAction,
} from "@/components/portal/kit";
import { usePortal } from "@/components/portal/portal-context";
import {
  Alert,
  Badge,
  Button,
  ErrorBox,
  Field,
  Input,
  Loading,
} from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dhakaToday, formatAmount, formatDate, num } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  RuleArea,
  RuleChange,
  RulePackDiff,
  RulePackExplanation,
  RulePackImpact,
  RulePackList,
} from "@/lib/types";

const AREA_COLOR: Record<RuleArea, "amber" | "blue" | "gray"> = {
  payroll: "amber",
  leave: "blue",
  tds: "blue",
  reference: "gray",
};

/** A rule value as a short string: JSON values are a list, not a wall of text. */
function value(v: unknown, lang: "bn" | "en"): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  if (typeof v === "number") return num(v, lang);
  return String(v);
}

export default function LawUpdatesPage() {
  const { t, lang } = useI18n();
  const { can } = usePortal();
  const [packId, setPackId] = useState<string | null>(null);
  const [from, setFrom] = useState(dhakaToday());
  const [explanation, setExplanation] = useState<RulePackExplanation | null>(
    null,
  );
  const explain = useAction();
  const accept = useAction();

  const packs = useApi<RulePackList>("/rule-packs");
  const query = packId ? `?from=${from}` : "";
  const diff = useApi<RulePackDiff>(
    packId ? `/rule-packs/${packId}/diff${query}` : null,
  );
  const impact = useApi<RulePackImpact>(
    packId ? `/rule-packs/${packId}/impact${query}` : null,
  );

  const mayAccept = can("rules.accept");
  const accepted = packs.data?.acceptedByMyCompany ?? [];
  const inUse = accepted[accepted.length - 1] ?? null;

  /** Choosing a pack or a date invalidates words written about the old one. */
  const choose = (id: string | null) => {
    setPackId(id);
    setExplanation(null);
    explain.clear();
    accept.clear();
  };

  if (packs.error)
    return <ErrorBox error={packs.error} onRetry={packs.reload} />;
  if (!packs.data) return <Loading />;

  const selected = packs.data.packs.find((p) => p.id === packId) ?? null;

  return (
    <div>
      <PageHeader title={t("lu.title")} subtitle={t("lu.subtitle")} />

      <Panel title={t("lu.published")}>
        <p className="mb-3 text-sm text-slate-600">{t("lu.hint")}</p>
        <Table
          rows={packs.data.packs}
          rowKey={(p) => p.id}
          empty={t("lu.none")}
          columns={[
            {
              key: "pack",
              label: t("lu.pack"),
              render: (p) => (
                <span>
                  <span className="font-medium">
                    {p.code} {p.version}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {p.title}
                  </span>
                </span>
              ),
            },
            {
              key: "values",
              label: t("lu.values"),
              className: "whitespace-nowrap",
              render: (p) => (
                <span className="text-xs">
                  {num(p.values, lang)}
                  {p.unverifiedValues > 0 && (
                    <span className="block text-amber-700">
                      {t("lu.unverified", {
                        n: num(p.unverifiedValues, lang),
                      })}
                    </span>
                  )}
                </span>
              ),
            },
            {
              key: "state",
              label: "",
              render: (p) =>
                inUse?.packId === p.id ? (
                  <Badge color="green">{t("lu.inUse")}</Badge>
                ) : null,
            },
            {
              key: "act",
              label: "",
              render: (p) => (
                <Button
                  variant={packId === p.id ? "primary" : "secondary"}
                  onClick={() => choose(packId === p.id ? null : p.id)}
                >
                  {packId === p.id ? t("lu.hide") : t("lu.review")}
                </Button>
              ),
            },
          ]}
        />
      </Panel>

      {selected && (
        <>
          <Panel title={t("lu.whatChanges", { pack: `${selected.code} ${selected.version}` })}>
            <div className="mb-3 max-w-xs">
              <Field label={t("lu.fromDate")} hint={t("lu.fromDateHint")}>
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setExplanation(null);
                  }}
                />
              </Field>
            </div>

            {diff.error ? (
              <ErrorBox error={diff.error} onRetry={diff.reload} />
            ) : !diff.data ? (
              <Loading />
            ) : diff.data.alreadyAccepted ? (
              <Alert kind="info">{t("lu.alreadyAccepted")}</Alert>
            ) : (
              <>
                <p className="mb-3 text-sm text-slate-600">
                  {diff.data.comparedWith
                    ? t("lu.comparedWith", { pack: diff.data.comparedWith })
                    : t("lu.comparedWithNothing")}
                </p>
                <Table
                  rows={diff.data.changes}
                  rowKey={(c: RuleChange) => c.key}
                  empty={t("lu.noChanges")}
                  columns={[
                    {
                      key: "rule",
                      label: t("lu.rule"),
                      render: (c) => (
                        <span>
                          <span className="font-medium">
                            {lang === "bn" && c.descriptionBn
                              ? c.descriptionBn
                              : c.descriptionEn}
                          </span>
                          <span className="block font-mono text-xs text-slate-500">
                            {c.key}
                          </span>
                        </span>
                      ),
                    },
                    {
                      key: "change",
                      label: t("lu.change"),
                      className: "whitespace-nowrap",
                      render: (c) => (
                        <span className="text-sm">
                          <span className="text-slate-500 line-through">
                            {value(c.before, lang)}
                          </span>{" "}
                          <span className="font-medium">
                            {value(c.after, lang)}
                          </span>
                          {c.unit && (
                            <span className="block text-xs text-slate-500">
                              {c.unit}
                            </span>
                          )}
                        </span>
                      ),
                    },
                    {
                      key: "where",
                      label: t("lu.where"),
                      render: (c) => (
                        <span className="text-xs">
                          <Badge color={AREA_COLOR[c.area]}>
                            {t(`lu.area.${c.area}`)}
                          </Badge>
                          <span className="mt-1 block text-slate-500">
                            {c.engineInput
                              ? t("lu.movesPayslips")
                              : t("lu.noPayslipEffect")}
                          </span>
                        </span>
                      ),
                    },
                  ]}
                />
              </>
            )}
          </Panel>

          {diff.data && !diff.data.alreadyAccepted && (
            <Panel title={t("lu.payrollImpact")}>
              {impact.error ? (
                <ErrorBox error={impact.error} onRetry={impact.reload} />
              ) : !impact.data ? (
                <Loading />
              ) : !impact.data.basis ? (
                <Alert kind="info">{t("lu.noPayrollYet")}</Alert>
              ) : (
                <>
                  <p className="mb-3 text-sm text-slate-600">
                    {t("lu.basis", {
                      period: impact.data.basis.period,
                    })}
                  </p>
                  {impact.data.note && (
                    <Alert kind="info">{impact.data.note}</Alert>
                  )}
                  {impact.data.summary && (
                    <div className="mb-4 grid gap-3 sm:grid-cols-3">
                      <Stat
                        label={t("lu.affected")}
                        value={`${num(impact.data.summary.employeesAffected, lang)} / ${num(impact.data.summary.employees, lang)}`}
                      />
                      <Stat
                        label={t("lu.netChange")}
                        value={formatAmount(impact.data.summary.netDelta, lang)}
                      />
                      <Stat
                        label={t("lu.taxChange")}
                        value={formatAmount(impact.data.summary.taxDelta, lang)}
                      />
                    </div>
                  )}
                  {impact.data.employees.length > 0 && (
                    <Table
                      rows={impact.data.employees}
                      rowKey={(e) => e.employeeId}
                      columns={[
                        {
                          key: "who",
                          label: t("lu.employee"),
                          render: (e) => (
                            <span>
                              {e.name}
                              <span className="block text-xs text-slate-500">
                                {e.employeeCode}
                              </span>
                            </span>
                          ),
                        },
                        {
                          key: "net",
                          label: t("lu.net"),
                          className: "whitespace-nowrap",
                          render: (e) => (
                            <span className="text-sm">
                              {formatAmount(e.netBefore, lang)} →{" "}
                              <span className="font-medium">
                                {formatAmount(e.netAfter, lang)}
                              </span>
                            </span>
                          ),
                        },
                        {
                          key: "tax",
                          label: t("lu.tax"),
                          className: "whitespace-nowrap",
                          render: (e) => (
                            <span className="text-sm">
                              {formatAmount(e.taxBefore, lang)} →{" "}
                              <span className="font-medium">
                                {formatAmount(e.taxAfter, lang)}
                              </span>
                            </span>
                          ),
                        },
                      ]}
                    />
                  )}
                </>
              )}
            </Panel>
          )}

          {diff.data && !diff.data.alreadyAccepted && (
            <Panel title={t("lu.explain")}>
              <p className="mb-3 text-sm text-slate-600">
                {t("lu.explainHint")}
              </p>
              <ActionMessage action={explain} />
              {explanation ? (
                <>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                    {explanation.explanation}
                  </p>
                  <p className="mt-2 text-xs text-slate-500">
                    {t("lu.explainedBy", { model: explanation.model })}
                  </p>
                </>
              ) : (
                <Button
                  disabled={explain.busy}
                  onClick={() =>
                    explain
                      .run(() =>
                        api.post<RulePackExplanation>(
                          `/ai/rule-packs/${selected.id}/explain?from=${from}`,
                        ),
                      )
                      .then((r) => r && setExplanation(r))
                  }
                >
                  {explain.busy ? t("lu.explaining") : t("lu.explainAsk")}
                </Button>
              )}
            </Panel>
          )}

          {mayAccept && diff.data && !diff.data.alreadyAccepted && (
            <Panel title={t("lu.accept")}>
              <p className="mb-3 text-sm text-slate-600">
                {t("lu.acceptHint", { date: formatDate(from, lang) })}
              </p>
              {diff.data.unverifiedValues > 0 && (
                <Alert kind="warning">
                  {t("lu.acceptUnverified", {
                    n: num(diff.data.unverifiedValues, lang),
                  })}
                </Alert>
              )}
              <ActionMessage action={accept} />
              <Button
                disabled={accept.busy}
                onClick={() =>
                  accept
                    .run(
                      () =>
                        api.post(`/rule-packs/${selected.id}/accept`, {
                          effectiveFrom: from,
                        }),
                      t("lu.accepted"),
                    )
                    .then((done) => {
                      if (done) {
                        packs.reload();
                        diff.reload();
                        impact.reload();
                      }
                    })
                }
              >
                {accept.busy ? t("lu.accepting") : t("lu.acceptButton")}
              </Button>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

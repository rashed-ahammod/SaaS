"use client";
/**
 * Onboarding from the company's own staff list (reshape plan W3).
 *
 *   upload the sheet -> read the proposed mapping and the units it will create
 *                    -> Confirm -> the ordinary import screen (dry run, commit)
 *
 * The Confirm step hands over to /portal/migration/:batchId on purpose: from
 * there on this is an ordinary migration, with the same row-by-row errors and
 * the same one-transaction commit, so nothing new has to be trusted.
 *
 * Nothing is saved until Confirm. The mapping shown here can be corrected
 * column by column first, and an unmapped column stays unmapped - the point of
 * the screen is that the company sees what we understood before we act on it.
 */
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  ActionMessage,
  PageHeader,
  Panel,
  Table,
  useAction,
} from "@/components/portal/kit";
import { usePortal } from "@/components/portal/portal-context";
import { Alert, Badge, Button, Field, Input, Select } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dhakaNow, num } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  OnboardingApplied,
  OnboardingMapping,
} from "@/lib/portal-types";

interface TemplateColumn {
  key: string;
  required: boolean;
  description: string;
}

const firstOfMonth = () => {
  const d = dhakaNow();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

export default function OnboardingPage() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const { company, can } = usePortal();
  const template = useApi<{ columns: TemplateColumn[] }>(
    can("data.import") ? "/imports/templates/employees" : null,
  );

  const [file, setFile] = useState<File | null>(null);
  const [proposal, setProposal] = useState<OnboardingMapping | null>(null);
  /** The mapping as the owner has it now: starts as the proposal's. */
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [cutOverDate, setCutOver] = useState(firstOfMonth());
  const read = useAction();
  const apply = useAction();

  const columns = template.data?.columns ?? [];
  const headers = proposal
    ? [...Object.keys(proposal.mapping), ...proposal.unmapped]
    : [];
  const placed = new Set(Object.values(mapping));
  /** Required columns with nothing mapped to them, after the owner's edits. */
  const blocking = columns
    .filter((c) => c.required && !placed.has(c.key))
    .filter(
      (c) =>
        !(c.key === "employee_code" && !placed.has("employee_code")) &&
        !(c.key === "full_name_en" && placed.has("full_name_bn")),
    )
    .map((c) => c.key);

  async function onRead(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    const seen = await read.run(() =>
      api.upload<OnboardingMapping>("/ai/onboarding/map", form),
    );
    if (seen) {
      setProposal(seen);
      setMapping(seen.mapping);
    }
  }

  async function onConfirm() {
    if (!file || !company) return;
    const form = new FormData();
    form.set("file", file);
    form.set("mapping", JSON.stringify(mapping));
    form.set("cutOverDate", cutOverDate);
    const done = await apply.run(() =>
      api.upload<OnboardingApplied>(
        `/companies/${company.id}/onboarding/apply`,
        form,
      ),
    );
    if (done) router.push(`/portal/migration/${done.batch.id}`);
  }

  /** One column's heading as the company wrote it. */
  const heading = (header: string) => proposal?.headings[header] ?? header;

  const newUnits = proposal
    ? (
        [
          ["branch", proposal.newOrgUnits.branches],
          ["department", proposal.newOrgUnits.departments],
          ["designation", proposal.newOrgUnits.designations],
          ["grade", proposal.newOrgUnits.grades],
        ] as const
      ).flatMap(([kind, names]) => names.map((name) => ({ kind, name })))
    : [];

  return (
    <div>
      <PageHeader title={t("ob.title")} subtitle={t("ob.intro")} />

      <Panel title={t("ob.upload")}>
        <ActionMessage action={read} />
        <form className="space-y-3" onSubmit={onRead}>
          <Field label={t("ob.file")} hint={t("ob.fileHint")}>
            <Input
              type="file"
              accept=".xlsx,.csv"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setProposal(null);
              }}
            />
          </Field>
          <Button type="submit" busy={read.busy} disabled={!file}>
            {t("ob.read")}
          </Button>
        </form>
      </Panel>

      {proposal && (
        <>
          <Panel title={t("ob.mapping")}>
            <p className="mb-3 text-sm text-slate-600">
              {t("ob.mappingIntro", { n: num(proposal.rows, lang) })}
            </p>
            {!proposal.modelUsed && (
              <div className="mb-3">
                <Alert kind="info">{t("ob.noModel")}</Alert>
              </div>
            )}
            <Table
              rows={headers.map((h) => ({ header: h }))}
              rowKey={(r) => r.header}
              columns={[
                {
                  key: "header",
                  label: t("ob.theirColumn"),
                  render: (r) => (
                    <span className="font-medium">{heading(r.header)}</span>
                  ),
                },
                {
                  key: "to",
                  label: t("ob.ourColumn"),
                  render: (r) => (
                    <Select
                      value={mapping[r.header] ?? ""}
                      onChange={(e) => {
                        const next = { ...mapping };
                        if (e.target.value) next[r.header] = e.target.value;
                        else delete next[r.header];
                        setMapping(next);
                      }}
                    >
                      <option value="">{t("ob.ignore")}</option>
                      {columns.map((c) => (
                        <option
                          key={c.key}
                          value={c.key}
                          disabled={
                            placed.has(c.key) && mapping[r.header] !== c.key
                          }
                        >
                          {c.key}
                          {c.required ? " *" : ""}
                        </option>
                      ))}
                    </Select>
                  ),
                },
              ]}
            />

            <div className="mt-3 space-y-2 text-sm">
              {proposal.numberedRows && <p>{t("ob.numbered")}</p>}
              {proposal.banglaNameOnly && <p>{t("ob.banglaNames")}</p>}
              {blocking.length > 0 && (
                <Alert kind="warning">
                  {t("ob.missingRequired", { keys: blocking.join(", ") })}
                </Alert>
              )}
            </div>
          </Panel>

          <Panel title={t("ob.newUnits")}>
            <p className="mb-3 text-sm text-slate-600">
              {t("ob.newUnitsIntro")}
            </p>
            {newUnits.length === 0 ? (
              <p className="text-sm text-slate-600">{t("ob.noUnits")}</p>
            ) : (
              <Table
                rows={newUnits}
                rowKey={(u) => `${u.kind}-${u.name}`}
                columns={[
                  {
                    key: "kind",
                    label: t("ob.unitKind"),
                    render: (u) => <Badge>{t(`ob.kind.${u.kind}`)}</Badge>,
                  },
                  { key: "name", label: t("ob.unitName") },
                ]}
              />
            )}
          </Panel>

          <Panel title={t("ob.confirm")}>
            <p className="mb-3 text-sm text-slate-600">
              {t("ob.confirmIntro")}
            </p>
            <ActionMessage action={apply} />
            <Field label={t("ob.cutOver")} hint={t("ob.cutOverHint")}>
              <Input
                type="date"
                value={cutOverDate}
                onChange={(e) => setCutOver(e.target.value)}
              />
            </Field>
            <Button
              busy={apply.busy}
              disabled={blocking.length > 0}
              onClick={onConfirm}
            >
              {t("ob.apply")}
            </Button>
          </Panel>
        </>
      )}
    </div>
  );
}

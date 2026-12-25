"use client";
/**
 * Opening a workspace (reshape plan W3), step 1 of onboarding.
 *
 * Invite code, workspace code, company name, the owner's e-mail and password.
 * On success the browser is signed in and the company record is created here,
 * so the next screen can get straight to the staff list: a company that has
 * just told us its name should not be asked for it again.
 *
 * There is no open sign-up. A server with no invite codes configured says so
 * instead of showing a form that cannot work.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { api, toError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

const WORKSPACE_KEY = "erp-workspace";

/** "Rangpur Knitwear Ltd" -> "rangpur-knitwear" */
function suggestWorkspace(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(ltd|limited|pvt|private|company|co)\b/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 2)
    .join("-")
    .slice(0, 41);
}

export default function SignUpPage() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState<boolean | null>(null);
  const [inviteCode, setInviteCode] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [workspaceEdited, setWorkspaceEdited] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/sign-up", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ open?: boolean }>)
      .then((b) => setOpen(Boolean(b.open)))
      .catch(() => setOpen(false));
  }, []);

  /** The workspace code follows the company name until the owner edits it. */
  function onCompanyName(value: string) {
    setCompanyName(value);
    if (!workspaceEdited) setWorkspace(suggestWorkspace(value));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/sign-up", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-erp-client": "pwa",
          "x-language": lang,
        },
        body: JSON.stringify({
          inviteCode: inviteCode.trim(),
          workspace: workspace.trim().toLowerCase(),
          companyName: companyName.trim(),
          email: email.trim().toLowerCase(),
          password,
        }),
      });
      if (!res.ok) throw await toError(res);
      localStorage.setItem(WORKSPACE_KEY, workspace.trim().toLowerCase());

      /**
       * The workspace exists and this browser is signed in. The company record
       * is a second step, and a failure here must not look like a failed
       * sign-up: the account is real either way, so send them on to the portal
       * and let them name the company there.
       */
      try {
        await api.post("/companies", { legalName: companyName.trim() });
      } catch {
        router.replace("/portal/organization");
        return;
      }
      router.replace("/portal/onboarding");
    } catch (err) {
      setError((err as Error).message || t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-4">
      <Card>
        <h1 className="text-xl font-semibold">{t("su.title")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("su.intro")}</p>

        {open === false && (
          <div className="mt-4">
            <Alert kind="info">{t("su.closed")}</Alert>
          </div>
        )}

        {open === true && (
          <form className="mt-4 space-y-3" onSubmit={onSubmit}>
            <Field label={t("su.inviteCode")} hint={t("su.inviteCodeHint")}>
              <Input
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                autoComplete="off"
                required
              />
            </Field>
            <Field label={t("su.companyName")}>
              <Input
                value={companyName}
                onChange={(e) => onCompanyName(e.target.value)}
                autoComplete="organization"
                required
              />
            </Field>
            <Field label={t("su.workspace")} hint={t("su.workspaceHint")}>
              <Input
                value={workspace}
                onChange={(e) => {
                  setWorkspaceEdited(true);
                  setWorkspace(e.target.value);
                }}
                autoComplete="off"
                required
              />
            </Field>
            <Field label={t("su.email")}>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </Field>
            <Field label={t("su.password")} hint={t("su.passwordHint")}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                minLength={10}
                required
              />
            </Field>

            {error && <Alert kind="error">{error}</Alert>}

            <Button type="submit" disabled={busy} className="w-full">
              {busy ? t("common.saving") : t("su.submit")}
            </Button>
          </form>
        )}

        <p className="mt-4 text-sm text-slate-600">
          {t("su.haveAccount")}{" "}
          <Link className="font-medium underline" href="/login">
            {t("su.signIn")}
          </Link>
        </p>
      </Card>
    </main>
  );
}

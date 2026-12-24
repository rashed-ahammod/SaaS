"use client";
/**
 * The AI assistant (WP11, reshaped in W1): questions about company policy and
 * the user's own leave, attendance and pay, in Bangla or English — and work it
 * draws up for the user to confirm. It never saves anything itself.
 *
 * Shown only while the API says the assistant is available (GET /ai/status). If
 * the AI does not answer in time, the user sees the server's message and every
 * other screen keeps working.
 *
 * The conversation itself lives in <AssistantChat>, shared with the home screen.
 */
import { AssistantChat } from "@/components/assistant-chat";
import { Alert, ButtonLink, Loading, PageTitle } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { AiStatus } from "@/lib/types";

export default function AssistantPage() {
  const { t } = useI18n();
  const status = useApi<AiStatus>("/ai/status");

  if (status.loading) return <Loading />;
  if (!status.data?.assistant.available) {
    return (
      <div>
        <PageTitle>{t("ai.title")}</PageTitle>
        <Alert kind="info">{t("ai.unavailable")}</Alert>
        <ButtonLink href="/home" variant="secondary" className="w-full">
          {t("nav.home")}
        </ButtonLink>
      </div>
    );
  }

  return (
    <div>
      <PageTitle>{t("ai.title")}</PageTitle>
      <AssistantChat />
    </div>
  );
}

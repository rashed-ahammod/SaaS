# AI-native reshape plan

**Date:** 10 December 2026 · **Target:** International AI Builders Congress, InfraSphere track (26 December 2026)
**Scope of this document:** the product and code changes only. The presentation is planned separately.

## 1. What we are turning the project into

> **Business infrastructure that AI agents operate for SMEs, and that keeps the AI safe.**
> The agents do the work. The existing rules, permissions and audit log make sure they cannot do harm.
> The owner approves.


Today the product is an ERP with a few AI features beside it. After the reshape, **AI is the main
way people use it**, and the ERP is the engine underneath:

| Layer | Role in the reshaped product | Already in the code |
|---|---|---|
| **Access** | Typed chat is the front door, answering from the tenant's own policy documents | AI gateway, assistant (read-only today), policy retrieval |
| **Records** | One trusted record of staff, pay and books | Employees, ledger, append-only audit log, data import |
| **Rules** | Labour and tax law as versioned, shared rule packs | `backend/rule-packs`, `modules/rules` |
| **Rails** | Money moves: payroll, bKash/bank files, tax deposits | Payroll engine, disbursement, payables, VAT |

Four agents, one per layer. No other new AI features.

## 2. Rules every change follows

1. **AI prepares, a person confirms.** No agent writes to the database. An agent returns a
   *proposal*; the screen shows it as a card; **Confirm calls the same API endpoint the normal
   screen already calls**. So every existing validation, permission check, approval chain and
   audit entry applies unchanged, and no new write path exists to secure.
2. **Numbers come from code, words come from AI.** Day counts, balances, tax amounts and
   budget figures are calculated by existing services. The AI only explains and summarizes them.
3. **Same permissions as the user.** Agent tools call existing service methods inside the
   signed-in user's request context (the pattern already used in
   `backend/src/modules/ai/assistant/assistant-tools.service.ts`).
4. **Every agent works without AI.** If the provider is down, the normal screens still work.
5. **Every agent has a test set** in `backend/test/ai-eval/` (English) and passes the
   existing release gate before it is switched on.
6. **No new modules.** We hide what we don't show; we don't delete it.

## 3. Work plan

Sixteen days. Each workstream ends with tests passing and the feature working on the deployed
server. If a workstream runs late, cut from the bottom of section 4, never skip the tests.

### W0 — Foundation (days 1–2)

| Task | Where | Done when |
|---|---|---|
| Run locally, seed, load the Padma Pilot rehearsal company; record the current test baseline (unit, integration, e2e) | `backend/scripts/pilot-rehearsal`, CI commands | All existing tests pass locally, or failures are listed |
| Switch on the real model: `AI_PROVIDER=anthropic` + key | `backend/.env`, Render dashboard | Assistant answers an English policy question with a real model |
| AI in every plan, not only `intelligent`: give `core` and `business` a quota, drop the plan check from availability | `backend/src/modules/ai/gateway/ai-gateway.service.ts` (`TIER_QUOTA`, `availability`) | A `core` tenant sees the assistant; quota still enforced |
| Deploy with `ALLOW_UNVERIFIED_RULES=true` | `infra/render.yaml`, `docs/operations/runbooks/deploy-free.md` | Public URL; payroll calculates on the demo company |
| Per-tenant module switch: a tenant setting listing enabled modules; portal and app menus show only those | tenant settings + `Frontend/web/src/components/portal/portal-shell.tsx`, `app-shell.tsx` | Hidden modules vanish from menus (APIs unchanged) |
| **Hybrid retrieval (RAG step 1):** `CREATE EXTENSION vector`, `embedding vector(768)` on `ai_policy_chunks`, HNSW cosine index; new `modules/ai/embeddings/` (provider interface, `gemini.provider.ts`, deterministic `fake.provider.ts`); embed at ingest; `search()` runs keyword and vector arms in parallel and fuses with RRF (k = 60), top 4 of ~20 per arm; backfill script | `backend/db/migrations/`, `backend/src/modules/ai/embeddings/`, `policies/policy-documents.service.ts` | A Bangla paraphrase that returns nothing today returns the right section, and the eval gate passes offline with the fake provider |
| **Ingest keeps working with AI off (rule 4):** if the embedding provider fails, store the chunk with a null embedding and fall back to keyword-only; backfill later | `policies/policy-documents.service.ts` | Uploading a policy document succeeds with the provider switched off |

**Modules shown:** People, Attendance, Leave, Approvals, Payroll, Finance (books, payables, VAT:
the money rails). **Hidden:** CRM and Sales, Support, Hiring, Performance, Commissions, Gate screens.

### W1 — Agent 1: Front door, typed chat (days 3–5; day 6 is a buffer)

The assistant stops being read-only and becomes the home screen.

**Backend** (`backend/src/modules/ai/assistant/`)
- New tools that **prepare**, never save:
  - `prepare_leave_request` → calls the existing leave preview
    (`POST /employees/:id/leave-requests/preview`, nothing saved) and returns the proposal with
    the day count and team warning.
  - `prepare_expense_claim` → returns a draft claim (amount, category, date), receipt optional.
  - `list_my_pending_approvals` (managers) → items with their brief from W4.
- Response gains a `proposal` field: `{ kind, payload, summary }`. Prompt updated: prepare when
  asked to do something; never claim it was done.
- **Self-RAG (RAG step 2):** after retrieval the model judges whether the excerpts actually cover
  the question, then either searches again with different words or says plainly it is not in the
  company's policies. Prompt work plus a little loop logic, in the same files this workstream
  already touches.
- **Raise `MAX_TURNS`** (`gateway/ai-gateway.service.ts:53`) from 4. The new prepare tools plus a
  self-RAG reflection round no longer fit in four turns: search -> reflect -> search again ->
  prepare -> answer. Six is the starting point; the eval set decides.
- **Wrap excerpts in `<document>` tags** in the `search_policy` tool result instead of returning
  bare JSON, and correct the stale header comment in `policies/policy-documents.service.ts` that
  already claims this. Ten minutes, and it makes the architecture description true.
- Prompt version bump; new test set `test/ai-eval/front-door.yaml`: English requests,
  dates like "this Thursday" or "next Sunday", ambiguous requests that must ask back, requests
  outside permission that must refuse.

**Frontend** (`Frontend/web/src/app/(app)/home`, `assistant`)
- Home = chat box + "needs you" list. Old home cards move below.
- Proposal card with **Confirm** (calls the normal endpoint, e.g. `POST .../leave-requests`
  with an idempotency key) and **Edit** (opens the normal form pre-filled).

**Done when:** an employee types *"I need leave this Thursday"*, sees a correct draft, taps
Confirm, and the request appears in the manager's approvals inbox through the normal chain.

### W2 — Agent 3: Compliance, law updates (days 7–10)

The most original piece: when the law changes, the agent explains what changed and what it does to
*this* company before the Admin accepts.

**Backend** (`backend/src/modules/rules/`)
- `GET /rule-packs/:id/diff` — deterministic diff between the tenant's accepted pack and the new
  one: changed, added and removed values with effective dates.
- `GET /rule-packs/:id/impact` — what-if payroll: run the **pure payroll engine**
  (`backend/src/payroll-engine`, no database access by design) for the last calculated month with
  the new values in memory; return per-employee and total differences. Nothing is saved.
  *Check on day 7 how rule values reach the engine; if a full what-if is too deep, fall back to
  listing affected employees per changed rule.*
- `POST /ai/rule-packs/:id/explain` — the agent turns diff + impact into a short explanation in
  English. Test set `test/ai-eval/law-update.yaml`.
- Accepting stays the existing `POST /rule-packs/:id/accept` (Admin, audited).
- New rule pack file `backend/rule-packs/bd-labour-2026.4.json` with one realistic change
  (for example a tax slab threshold), clearly marked as a demo pack.

**Frontend** (`Frontend/web/src/app/(portal)/portal/`, new `rules` section)
- "Law updates" screen: current pack, available pack, the AI explanation, the changes table,
  the impact table, **Accept**.
- Banner on the portal dashboard when a newer pack is available.

**Done when:** after publishing 2026.4, the Admin sees the explanation and exact impact, accepts,
recalculates payroll, and the payslips match the impact shown.

### W3 — Agent 2: Onboarding from any Excel (days 11–13)

A company joins by uploading the staff list it already has.

**Backend** (`backend/src/modules/data-import/` + `ai/`)
- `POST /ai/onboarding/map` — reads the uploaded sheet's headers and **a few masked sample rows**
  (NID, phone and bank numbers masked before they reach the model). Returns:
  - a column mapping to the `employees` template keys (`templates.ts`);
  - the distinct branch, department, designation and grade names it found, which do not exist yet.
- `POST /onboarding/apply` — after the owner confirms: creates the missing org units through the
  existing org services, writes a file in the template format, then runs the **existing** import
  flow (`upload` → `dry-run` → `commit`). Validation errors show per row as today.
- Test set `test/ai-eval/onboarding-mapping.yaml`: messy English headers (e.g. "Dept", "Joining"), merged
  name columns, missing columns.
- Sign-up: expose `identity/tenant-bootstrap.ts` as a sign-up endpoint behind an invite code
  (no open public sign-up for now), rate-limited.

**Frontend**
- Sign-up → company name → upload Excel → review mapping and new departments → Confirm →
  import result with any rows to fix.

**Done when:** a 30-row sheet with non-standard headers (e.g. "নাম", "Dept", "Joining") becomes a
working company with employees in under five minutes, with no manual mapping in the happy path.

### W4 — Agent 4: Operations briefs (day 14)

Mostly built: payroll warning explanations already exist (`ai/explanations/flag-explanations.service.ts`).

- **Approval brief:** for each inbox item, code gathers the facts (balance after, team members
  already off on those dates, policy checks, this employee's requests this month); the agent
  writes one line. Shown in the approvals inbox and in the front door's "needs you" list.
- **Month checklist:** code computes the month's state (attendance locked? exceptions left?
  payroll calculated? flags explained? payment file made?); the agent writes a short summary.
- Test set `test/ai-eval/approval-brief.yaml`.

**Done when:** each item in a manager's inbox shows a correct one-line brief, and the brief never
contradicts the facts it was given.

### W5 — Simplify and harden (days 15–16)

- First-run checklist: *Company created → Staff imported → Policy set → First month run*.
- Clean labels on every screen in the demo path; no raw keys or jargon.
- One e2e test per agent (`Frontend/web/e2e`).
- AI-off check: switch the provider off and walk the whole path; every screen still works.
- Re-deploy; full run-through on the live server; fix only bugs, add nothing.

## 4. If time runs short, cut in this order

1. Month checklist (W4, second half)
2. `prepare_expense_claim`
3. What-if impact in W2 (fall back to "affected employees")
4. Onboarding sign-up page (create the demo company by script, keep the Excel mapping)

Never cut: the confirm-before-save rule, the test sets, the AI-off fallback, **or the two RAG
tasks in W0 and W1** — they carry 17 of the submission's marks (section 7) for about three days
of work, which is the best return on the board.

## 5. Decisions needed before day 1

| Decision | Recommended |
|---|---|
| AI provider and key | Anthropic, as already wired (`AI_PROVIDER=anthropic`) |
| Who builds what | Backend person on W1/W2 backend; frontend person on W0 menus, then W1/W2 screens |
| Demo companies | Padma Pilot (36 staff) + one small company (8 staff) created through W3 onboarding |
| Branch to work on | One branch per workstream, merged into `main` when its "Done when" passes |

## 6. Risks

| Risk | Mitigation |
|---|---|
| What-if payroll deeper than expected | Fallback to affected-employee list (W2) |
| Model gives wrong dates or amounts | Numbers come from code; proposal is always reviewed; test sets cover date phrases |
| Live AI slow or down | AI-off fallback; 25 s timeout already configured (`AI_TIMEOUT_MS`) |
| Scope creep | Section 4 cut list; no new modules |
| Embedding provider has no free quota left | `gemini-embedding-001` free tier is the plan; the deterministic fake keeps tests and local work running, and keyword-only retrieval still answers |
| Retrieval changes break answers that work today | The eval gate (`npm run ai:eval`) runs before and after; hybrid only adds a second arm, it never removes the keyword one |

## 7. Submission scoring: the RAG section

The retrieval part of the entry form is worth **17 marks**: twelve for techniques (+3 each,
**capped at four ticks** — a fifth earns nothing) and five for the architecture description.
The work in W0 and W1 above takes all seventeen.

**Tick exactly these four:**

> **Vector Database · Hybrid Search (Keyword + Vector) · Agentic RAG / Multi-step Retrieval · Self-RAG**

All four are true once W0 and W1 ship. Agentic RAG is already true today — `search_policy` is a
tool rather than a fixed pre-prompt step, and the gateway loop allows several searches per
answer — so it costs nothing.

Two other boxes also become true (Naive RAG, Variable / Semantic Chunking: the chunking is
genuinely variable and heading-aware, not fixed-size) but the cap is already reached, so they
are spares. If the form has to go in before W0 lands, the honest ticks at that moment are
**Agentic RAG** and **Variable / Semantic Chunking**; Self-RAG must not be ticked until W1 ships.

**Contextual RAG is deliberately not in scope.** The Anthropic-style per-chunk preamble is a real
accuracy lift, but it is the only retrieval step with a recurring token cost, it adds a day, and
it earns no marks once four boxes are ticked. If the architecture description still claims it,
that sentence comes out.

**The architecture description must be rewritten to match.** The current draft claims embeddings,
pgvector, RRF and `<document>` tags that are not in the tree yet. After W0 and W1 all of that is
true except the contextual preamble — delete that one sentence and the paragraph is accurate.
A judge reading the repo will check, and five marks for an honest paragraph is the easiest five
on the form.

Full detail of the retrieval work, including what is already built and what was considered and
dropped, is in `docs/rag-build-plan.md`. This plan holds the schedule; that one holds the
reasoning.

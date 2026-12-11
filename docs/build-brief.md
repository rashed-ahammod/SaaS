# Build brief: Amar Office. AI does the work. Control is yours.

**For:** Claude (the coding agent) and the team. When the user says "build B1" or "continue", work from this file.
**Replaces:** `docs/ai-native-reshape-plan.md` for what to build. That file stays as history.
**Event:** International AI Builders Congress, InfraSphere track, 26 December 2026.
**Today:** 11 December 2026. Build days: 11 to 25 December (15 days). 26 December is the presentation.

---

## 1. What we are building

> **Amar Office: AI does the work. Control is yours.**
> Business infrastructure for workforce-to-money compliance in Bangladeshi SMEs. Use the tagline in the product, pitch and submission;
> "infrastructure" stays as the technical description for the InfraSphere track.
> The chain is *people → time → pay → books → tax*, under one body of labour and tax law.
> AI agents operate that chain. Code, rule packs, permissions and the audit log keep the agents
> safe. A person approves every action.

The product already exists as a full ERP + CRM (WP0 to WP31). We do **not** rebuild it. We add:

1. a **proposal ledger**, the one safe door through which any AI acts;
2. **four agents** that use that door;
3. an **MCP server**, so outside agents (Claude Desktop and others) can use the same door;
4. a **module switch** that hides everything outside the domain;
5. **evidence**: tests, an "AI actions" screen, an MCP usage log.

English only. Typed chat only. No voice, no Bangla work (the existing Bangla UI stays as it is).

## 2. Rules for every change

1. **AI prepares, a person confirms.** No agent writes business data. An agent creates a *proposal*.
   Confirm calls the **same existing endpoint** the normal screen calls (with an idempotency key), so
   every validation, permission, approval chain and audit entry applies unchanged. No new business write path.
2. **Numbers come from code, words come from AI.** Day counts, balances, tax and payroll figures come
   from existing services. The model only explains.
3. **Same permissions as the user.** Agent tools run in the signed-in user's request context
   (pattern: `backend/src/modules/ai/assistant/assistant-tools.service.ts`). MCP callers act as a real user too.
4. **Every agent works without AI.** Provider off means the normal screens still work.
5. **Every agent has an English eval set** in `backend/test/ai-eval/` and passes before it is switched on.
6. **No new business modules.** Hide, never delete. The only new tables are the proposal ledger and tenant module settings.
7. **Never claim what is not built.** The pitch, the submission and the demo may only say what passes its "Done when".
8. **Definition of done for any task:** `npm run typecheck`, `npm run lint`, `npm test` pass in `backend/`;
   integration tests (`npm run test:int`) pass for anything touching the database; `npm run ai:eval` passes for AI work;
   the feature works on the deployed server. Report failures with their output, do not hide them.
9. One git branch per workstream, merged to `main` when its "Done when" passes. Commit only when asked.

## 3. Already done (reuse, do not rebuild)

| Capability | Where |
|---|---|
| Hash-chained audit log + nightly verifier | `backend/src/platform/audit/audit.service.ts`, `audit-chain-verifier.ts` |
| Idempotency keys | `backend/src/platform/idempotency` |
| Transactional event outbox, signed webhooks | `backend/src/platform/outbox/outbox.service.ts`, `outbox-dispatcher.ts` |
| Tenant isolation (Postgres RLS) | `backend/src/platform/tenancy`, `docs/adr/0002-tenancy-and-database-roles.md` |
| Permissions, scopes, approval engine (maker-checker) | `backend/src/modules/approvals`, `backend/src/modules/identity` |
| Versioned rule packs, accept flow | `backend/rule-packs/`, `backend/src/modules/rules` |
| Pure payroll engine (no DB access) | `backend/src/payroll-engine` |
| Money rails: payroll, disbursement, payables, tax at source, VAT, ledger | `backend/src/modules/{payroll,disbursement,payables,vat,ledger}` |
| AI gateway (quota, masking, fake provider), eval harness | `backend/src/modules/ai/gateway`, `backend/src/modules/ai/eval`, `backend/test/ai-eval` |
| Read-only assistant with tools | `backend/src/modules/ai/assistant` |
| Payroll flag explanations | `backend/src/modules/ai/explanations/flag-explanations.service.ts` |
| Leave preview that saves nothing | `POST /employees/:employeeId/leave-requests/preview` in `backend/src/modules/leave/leave.controller.ts` |
| Data import: upload, dry-run, commit | `backend/src/modules/data-import` (`templates.ts`) |
| Tenant bootstrap | `backend/src/modules/identity/tenant-bootstrap.ts` |
| Portal menu, single source of screens | `Frontend/web/src/lib/portal-guide.ts` (`GROUPS`), used by `components/portal/portal-shell.tsx` and `screen-search.tsx` |
| Deploy blueprint, CI, demo flag, pilot rehearsal | `infra/render.yaml`, `.github/workflows`, `ALLOW_UNVERIFIED_RULES`, `backend/scripts/pilot-rehearsal` |

## 4. What is hidden (menu only; APIs, data and tests unchanged)

Done through the module switch (B0). Every screen in `GROUPS` gets a `module` id.

- **Shown:** Dashboard; People (employees, lifecycle, organization, users); Time (attendance, leave); Approvals and chains;
  Payroll (runs, items, setup); Money (vouchers, accounts, reports, close, bills, bank, tax, VAT, compliance, expenses);
  AI (assistant, law updates, AI actions); Audit; Data migration; Integrations. The employee PWA stays, with a new Home.
- **Hidden:** CRM (leads, customers, opportunities, forecast, territories); Sales (quotations, orders, catalogue, commission,
  invoices, receipts, receivables); Support tickets; Hiring (openings, positions, plan, interviews); Performance (cycles, team, proposals);
  Gate 1, 2 and 3 report screens.
- **Hidden by default, show only if a demo step needs them:** vendors, procurement, budgets, assets, stock.

## 5. Work items

Order matters. B1 is the base for B2, B3, B4, B5, B6 and B7.

### B0. Foundation (11 to 12 Dec)

| Task | Where | Done when |
|---|---|---|
| Baseline: run typecheck, lint, unit, integration and e2e; list any failures | `backend/`, `Frontend/web/` | Results recorded in `docs/build-log.md` |
| Real model on: `AI_PROVIDER=anthropic` and key | `backend/.env`, Render dashboard | Assistant answers a policy question with a real model |
| AI in every plan: add quota for `core` and `business`, drop the plan check from `availability()` | `backend/src/modules/ai/gateway/ai-gateway.service.ts` (`TIER_QUOTA`) | A `core` tenant sees the assistant; quota still enforced; existing tests updated |
| Module switch: tenant setting `enabled_modules`; add `module` to each screen in `GROUPS`; filter sidebar, search and guide | `Frontend/web/src/lib/portal-guide.ts`, `portal-shell.tsx`, `screen-search.tsx`, backend tenant settings | Hidden modules vanish from menu and search; direct APIs unchanged. **Verify first** where tenant settings are stored (`modules/system`, tenant record). |
| Deploy with `ALLOW_UNVERIFIED_RULES=true` | `infra/render.yaml`, `docs/operations/runbooks/deploy-free.md` | Public URL; payroll calculates on the Padma Pilot demo company |
| MCP-for-building set-up (see B9): `.mcp.json` committed, usage log started | repo root, `docs/mcp-usage-log.md` | At least one real entry logged |

### B1. Proposal ledger (13 Dec): the infrastructure piece

New migration in `backend/db/migrations` (next number after the latest) and a small module.

- Table `ai_proposals`: `id`, `tenant_id` (RLS like other tables), `kind`, `payload` (JSON), `summary`, `proposed_by_user_id`,
  `proposed_via` (`assistant` | `mcp` | `onboarding` | `rules`), `status` (`proposed` | `confirmed` | `rejected` | `expired`),
  `target_method`, `target_path`, `confirmed_by_user_id`, `confirmed_at`, `result_ref`, `created_at`, `expires_at`.
- `POST /proposals` (create, from an agent tool), `GET /proposals` (mine; admins see all), `GET /proposals/:id`,
  `POST /proposals/:id/confirm` (calls the target endpoint **as the confirming user** with an idempotency key, then marks it confirmed),
  `POST /proposals/:id/reject`.
- Only the user the proposal was made for may confirm it. Expired or already-confirmed proposals cannot be confirmed again.
- On confirm: write an audit entry through `AuditService` linking the proposal and the resulting record; publish `proposal.confirmed`
  through the outbox (use the pattern in `outbox.service.ts`; payloads must hold no personal data).
- Only an allow-list of target endpoints can be confirmed (leave request, expense claim, rule-pack accept, import commit). Everything else is rejected.
- Tests: unit and integration (cross-tenant isolation, wrong-user confirm, double confirm, expired, endpoint not on allow-list).

**Done when:** a proposal created for a leave request does not change any leave data until confirmed; confirming it creates the request
through the normal endpoint, shows in the audit log, and a second confirm is refused.

### B2. Agent 1: front door, typed chat (14 to 15 Dec)

- Assistant tools that **prepare** (create proposals, never save): `prepare_leave_request` (uses the existing leave preview for the
  day count and team warning), `prepare_expense_claim` (draft with amount, category, date), `list_my_pending_approvals` (managers).
- Response gains `proposal: { id, kind, payload, summary }`. Prompt rule: prepare when asked to do something; never say it was done. Bump the prompt version.
- Eval set `backend/test/ai-eval/front-door.yaml`: English requests, date phrases ("this Thursday", "next Sunday"), ambiguous requests
  that must ask back, requests beyond the user's permission that must refuse, and figures that must equal service output.
- Frontend: `Frontend/web/src/app/(app)/home` becomes chat plus a "needs you" list (old cards move below). Proposal card with
  **Confirm** (calls `POST /proposals/:id/confirm`) and **Edit** (opens the normal form pre-filled).

**Done when:** an employee types *"I need leave this Thursday"*, sees a correct draft with day count, taps Confirm, and the request
appears in the manager's approvals inbox through the normal chain.

### B3. MCP server (16 to 17 Dec)

Let any MCP-capable agent operate the domain through the same safe door.

- A small package `mcp-server/` (TypeScript, official `@modelcontextprotocol/sdk`, stdio transport for Claude Desktop; HTTP later if time).
  It **calls the existing REST API** with a user's bearer token; it does not touch the database. So all permissions, RLS and audit apply.
  **Verify first** how the API authenticates (cookie via the Next proxy versus a bearer token) and add the smallest change needed for a token-based client.
- Tools (read): `get_leave_balance`, `list_pending_approvals`, `get_payroll_status`, `list_rule_packs`.
- Tools (prepare): `prepare_leave_request`, `prepare_expense_claim`, `explain_rule_change`. Each returns a proposal id and summary and says clearly that a person must confirm in the app.
- **No confirm tool.** Confirmation is human, in the app. This is the point.
- `mcp-server/README.md`: how to connect Claude Desktop, with a config example and the demo prompt.
- Tests: tool schemas, a refused call for a user without permission, and one end-to-end run against the local API.

**Done when:** Claude Desktop connects, the user asks for leave, a draft proposal appears in the app's "needs you" list, and nothing is saved until Confirm.

### B4. Agent 3: law updates (18 to 20 Dec)

- `GET /rule-packs/:id/diff`: deterministic diff between the tenant's accepted pack and the new one (changed, added, removed values with effective dates).
- `GET /rule-packs/:id/impact`: what-if payroll. Run the pure engine (`backend/src/payroll-engine`) for the last calculated month with the
  new values in memory; return per-employee and total differences. Saves nothing. **Check on day 1 of this item** how rule values reach the engine;
  if a full what-if is too deep, fall back to listing affected employees per changed rule.
- `POST /ai/rule-packs/:id/explain`: the agent turns diff and impact into a short explanation (English).
- Accept stays the existing `POST /rule-packs/:packId/accept` (Admin, audited), now reachable as a proposal.
- New demo pack `backend/rule-packs/bd-labour-2026.4.json` with one realistic change (for example a tax slab threshold), clearly marked as a demo pack.
- Eval set `law-update.yaml`.
- Frontend: "Law updates" screen in the portal (current pack, available pack, explanation, changes table, impact table, Accept) and a dashboard banner.

**Done when:** after publishing 2026.4 the Admin sees the explanation and exact impact, accepts, recalculates payroll, and the payslips match the impact shown.

### B5. Agent 2: onboarding from any Excel (21 to 22 Dec)

- `POST /ai/onboarding/map`: reads the sheet's headers and a few **masked** sample rows (NID, phone and bank numbers masked before they reach the model).
  Returns a column mapping to the `employees` template keys (`backend/src/modules/data-import/templates.ts`) and the department, designation and grade names that do not exist yet.
- `POST /onboarding/apply` (as a proposal): creates missing org units through existing org services, writes a file in the template format,
  then runs the **existing** import flow (upload, dry-run, commit). Row errors show as today.
- Invite-code sign-up using `backend/src/modules/identity/tenant-bootstrap.ts`, rate-limited. No open public sign-up.
- Eval set `onboarding-mapping.yaml`: messy English headers ("Dept", "Joining"), merged name columns, missing columns.
- Frontend: company name, upload, review mapping and new departments, Confirm, result with rows to fix.

**Done when:** a 30-row sheet with non-standard headers becomes a working company with employees in under five minutes, no manual mapping on the happy path.

### B6. Agent 4: operations briefs and the AI actions screen (23 Dec)

- Approval brief: for each inbox item, code gathers the facts (balance after, team members already off, policy checks, this employee's requests this month);
  the agent writes one line. Shown in the approvals inbox and in "needs you". Eval set `approval-brief.yaml`.
- **AI actions screen** in the portal (extend `/portal/audit`): every proposal with who proposed, via what (assistant, MCP), who confirmed, when, status, and the audit hash.
- Month checklist summary is optional; cut first.

**Done when:** each manager's inbox item shows a correct one-line brief that never contradicts its facts, and the AI actions screen lists the demo proposals with their audit links.

### B7. Harden and rehearse (24 to 25 Dec)

- First-run checklist: company created, staff imported, policy set, first month run.
- Clean labels on every screen in the demo path; no raw keys.
- One e2e test per agent in `Frontend/web/e2e`, plus one for the MCP flow if feasible.
- **AI-off check:** switch the provider off and walk the whole demo path; every screen still works.
- Redeploy; full run-through on the live server; fix only bugs, add nothing.
- Write `docs/demo-script.md` (screens, order, exact prompts) and record a backup video of the demo.

### B8. Evidence (all through)

Keep these current; the submission and pitch point at them.
- `docs/build-log.md`: dated notes of what passed, with command output summaries.
- `docs/mcp-usage-log.md`: every real use of an MCP server while building, see B9.
- Claim-to-proof table (section 7) filled in with the actual test or screen for each claim.

### B9. MCP used while building (start on 11 Dec; log as you go)

Use only servers that earn their place, and log each use honestly. Do not add a server just to list it.

| Server | Real use in this project | Log entry should say |
|---|---|---|
| Postgres (read-only, local dev database) | Inspect `audit_log`, RLS policies and the schema before writing the B1 migration | the query and what it changed in the design |
| GitHub | Branches and PRs per workstream, CI results | PR links |
| Playwright or a browser MCP | Walk the demo path as Admin, HR and Employee; reproduce bugs | what was driven and what was found |
| Figma (optional) | Pull the Home chat and Law updates screens into code if designed there | file link and the screens built |

Commit `.mcp.json` with **no secrets** (use environment variables). Template for `docs/mcp-usage-log.md`:

```
| Date | Server | Task | What it did | Result / link |
```

## 6. Order and cut list

Order: B0, B1, B2, B3, B4, B5, B6, B7. B8 and B9 run throughout.

If time runs short, cut in this order: month checklist, `prepare_expense_claim`, what-if impact (fall back to affected employees),
onboarding sign-up page (create the demo company by script, keep the Excel mapping), HTTP transport for MCP (keep stdio).

**Never cut:** the proposal ledger and confirm-before-save, the eval sets, the AI-off fallback, the AI actions screen, the MCP prepare flow.

## 7. Claim to proof (use in the demo and the submission)

| Claim | Proof to show |
|---|---|
| Agents cannot act without a person | A proposal stays `proposed` until Confirm; the business table has no new row before it |
| Agents cannot exceed the user's rights | The same request from a user without permission is refused (eval case and e2e) |
| Every AI action is traceable and tamper-evident | AI actions screen with audit hash; audit chain verifier reports no break |
| Law is data, not code | Accept 2026.4; the impact shown before accepting equals the recalculated payslips |
| Works without AI | Provider off; the demo path still works |
| Numbers come from code | Eval cases assert figures equal service or engine output |
| Any agent can operate it safely | Claude Desktop through the MCP server creates a proposal; a human confirms in the app |

**Honest limits to state:** four agents plus the MCP prepare tools, not "AI runs the whole company"; no public developer platform or
marketplace yet; the MCP server is a first step toward one.

## 8. Open decisions (answer before the item that needs them)

| Decision | Needed by | Recommended |
|---|---|---|
| Product and team names for the deck | 20 Dec | Fill the `[placeholders]` in `docs/pitch-deck.md` |
| Show procurement, budgets, assets or stock in the demo? | B0 | Hidden unless a step needs them |
| MCP auth: bearer token for API clients | B3 start | Smallest change that lets a token act as one real user |
| Which two or three MCP servers to use while building | B0 | Postgres (read-only), GitHub, Playwright |

## 9. Status

Update this list as work lands.

- [ ] B0 Foundation
- [ ] B1 Proposal ledger
- [ ] B2 Agent 1: front door
- [ ] B3 MCP server
- [ ] B4 Agent 3: law updates
- [ ] B5 Agent 2: onboarding
- [ ] B6 Agent 4 briefs and AI actions screen
- [ ] B7 Harden and rehearse
- [ ] B8 Evidence files current
- [ ] B9 MCP build log has real entries

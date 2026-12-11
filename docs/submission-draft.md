# Submission draft: Amar Office

Track: InfraSphere · International AI Builders Congress · 26 December 2026

> **Before you paste this:** sections 5 and 6 describe the AI layer. Keep the status wording exactly as written until each item in
> `docs/build-brief.md` (section 9) is ticked, then update the status line. Paste the Figma link where marked.

## 1. Name and tagline

**Amar Office**: AI does the work. Control is yours.

## 2. One line

AI agents run a Bangladeshi company's people, payroll and books. Rules, permissions and an audit trail keep them safe, and a person approves every action.

## 3. Short description (about 100 words)

Amar Office is a back office for Bangladeshi companies with 50 to 1,000 staff, covering people, attendance, leave, payroll, accounts, VAT and tax.
AI agents do the routine work: drafting leave and expense requests, explaining a law change and its exact payroll impact, turning any staff Excel
into a working company, and writing a one-line brief on every approval. An agent never saves anything itself. It prepares a proposal, the user's own
permissions and approval chain apply, a person confirms, and every step lands in a tamper-evident audit log. An MCP server lets outside agents, such as
Claude, use the same safe door.

## 4. The problem

- Payroll, tax and PF are still done by hand in Excel, and one mistake reaches every employee.
- The 2025 to 2026 Labour Act amendments now cover office staff, so rules keep changing.
- Companies want AI to do this work, but an agent with direct access to salaries and ledgers is a risk nobody can accept or prove safe.
- Foreign software lacks Mushak VAT, BDT tax rules and bKash.

## 5. How it works

The domain is one chain: **people → time → pay → books → tax**, under one body of Bangladesh law.

1. **Agent proposes.** A stored proposal; nothing is saved yet.
2. **Rules and permissions apply.** The same checks as for the signed-in user. Numbers come from code; the AI only explains.
3. **A person confirms.** Through the normal approval chain, with maker-checker on money.
4. **Audit.** Every step is recorded in a hash-chained log that is verified every night.

Four agents use this path:

- **Front door:** type a request; get a draft with the day count and team warning; confirm.
- **Law updates:** a new rule pack shows what changed and the exact effect on this company's payroll before the Admin accepts.
- **Onboarding:** upload any staff Excel; the assistant maps the columns (sensitive fields masked) and sets the company up through the normal import.
- **Operations briefs:** a short, fact-based line on every item waiting for approval.

Every agent also works with AI switched off: the normal screens remain.

## 6. MCP, at both ends

- **While building:** we used the Figma MCP server to design the product screens (the log is in `docs/mcp-usage-log.md`). [Add Postgres, GitHub or Playwright here only if you have used them, with counts.]
- **In the product:** Amar Office exposes its own MCP server with read and prepare tools. It has no confirm tool: confirmation is always a person, in the app.

## 7. Technology

NestJS modular monolith (TypeScript) with PostgreSQL row-level tenant isolation; Next.js portal and mobile PWA; a versioned rule-pack engine with a pure
payroll calculator; an AI gateway with quotas, masking and an evaluation harness; an event outbox with signed webhooks; n8n for notifications.

## 8. Design

Figma: [paste the share link, set to "Anyone with the link can view"]
Screens: architecture, employee home, approvals with AI briefs, law updates, AI actions, onboarding from Excel.

## 9. Business model

Per active employee per month in three tiers, with AI agents included in every tier and usage quotas that rise with the plan. Setup and data-migration
fees, on-premise licences for banks and groups, and extra AI credits come on top.

## 10. Status (keep this accurate)

- **Built:** the complete ERP foundation: HR, attendance, leave, payroll, finance, VAT, procurement, CRM, recruitment and performance, with the audit log, tenant isolation and approval engine.
- **Built for this event:** [tick only what is working: proposal ledger · four agents · MCP server · AI actions screen].
- **Next:** two to three pilot companies running two payrolls in parallel with their current system before go-live.

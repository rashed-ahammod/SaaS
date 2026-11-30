# Gate 1 rehearsal: Padma Pilot Ltd

A made-up company to practise the whole Gate 1 flow before a real pilot:
migration, attendance, payroll, the parallel comparison, explaining the differences, and
acceptance by a second person.

**This is a rehearsal, not a pilot.** The data and the old-system register were made up
for this rehearsal. Passing Gate 1 here shows the flow works and the team knows it. It
does **not** show the ERP pays a real company correctly, and it must not be presented as a
pilot. The [runbook](../../../docs/operations/runbooks/gate-1-parallel-payroll.md) still
applies to the first real company.

## What is in it

| File | What it is |
|---|---|
| `data/1-employees.csv` ... `6-bank_accounts.csv` | the migration files: 36 employees in 2 branches and 6 departments, salaries, July-September pay and tax already paid in the old system, 3 salary advances, bank and bKash/Nagad accounts. Cut-over date: 1 October 2026 |
| `data/scenario.json` | the organization, the attendance pattern (who was absent when), commissions, and the November increment |
| `data/legacy-register-2026-10.csv`, `-2026-11.csv` | the "old system" payroll register for October and November: what HR uploads in Gate 1 |
| `load.ts` | loads everything through the API (the same rules as the screens) |

The old system rounds tax and net to whole taka, so use a **tolerance of 1.00**.

## Before you start

- Calculating payroll needs rule values that are allowed on that server. On your own
  machine (`NODE_ENV=development`) it works. On a production server, Calculate stops with
  *"statutory value has not been verified"* until the values are verified (see
  [rule-values-and-vat.md](../../../docs/operations/runbooks/rule-values-and-vat.md)).
- The months are October and November 2026. Both must have ended (they have, from
  1 December 2026).

## 1. Load the company

From `backend/`:

```bash
# your own machine (API on port 3000, demo seed loaded)
npm run pilot:rehearsal -- setup

# another server: point at the API (not the web app) and sign in as the workspace owner
REHEARSAL_API_URL=https://<your-api-host> REHEARSAL_WORKSPACE=<workspace> \
REHEARSAL_LOGIN=<owner e-mail> REHEARSAL_PASSWORD=<password> \
REHEARSAL_USER_PASSWORD=<password for the 3 pilot logins> \
npm run pilot:rehearsal -- setup
```

Where 2FA is on, it asks for a code at sign-in, for each role it grants, and for the
punch-machine key. It is safe to run again.

It creates **Padma Pilot Ltd** and three logins (password `Pilot-Pass-2026` unless you set
`REHEARSAL_USER_PASSWORD`). The pilot logins have HR, Accounts and Admin roles, so on a
server with 2FA they must set up 2FA the first time they sign in.

| Login | Role | Does |
|---|---|---|
| `pilot.hr@padma-pilot.test` | HR (Shahana Parvin) | runs payroll, uploads the register, explains differences |
| `pilot.accounts@padma-pilot.test` | Accounts (Rezwanul Haque) | verifies the run, accepts the comparison |
| `pilot.admin@padma-pilot.test` | Admin (Khaled Mahmud Chowdhury, MD) | approves the run |

October and November punches are sent from two ZKTeco "machines", and October attendance
is locked, with 3 commissions entered.

## 2. October

Pick **Padma Pilot Ltd** at the top of the portal.

1. **HR:** Payroll runs → new regular run for October 2026 → Calculate. Read the flags
   (one: a missing out-punch) and clear them with a reason.
2. **HR:** Parallel payroll (Gate 1) → choose the October run, tolerance `1.00`, upload
   `data/legacy-register-2026-10.csv`.
3. **HR:** open the comparison. For every employee who is not a match, find the cause
   (employee screen, attendance, salary history, payroll lines) and act on it:
   if the old system is right, fix the ERP, recalculate, and upload again; otherwise write
   the explanation.
4. **Accounts:** accept the comparison.
5. **HR** submits the run, **Accounts** verifies it, **Admin** approves it. November needs
   October approved.

## 3. November

```bash
npm run pilot:rehearsal -- november
```

This locks November, enters 2 commissions and records an increment from 16 November.
Then repeat steps 1 to 5 for November with `data/legacy-register-2026-11.csv`.

After both months are accepted and up to date, the Gate 1 screen shows **passed**.

## The five-minute version on Demo Trading

To only *show* the Gate 1 screen on the demo company, without loading Padma Pilot:

1. **HR** (`farzana.akter@demo.test`): lock October attendance, create the October run,
   Calculate.
2. `npm run pilot:demo-register -- 2026-10` writes
   `data/demo-register-demo-trading-ltd-2026-10.csv` from that run, rounded to whole taka,
   with three differences put in on purpose (it prints them).
3. Upload it with tolerance `1.00`, explain the three, and accept as **Accounts**
   (`sujit.das@demo.test`).

That register is made from the ERP's own figures, so it shows the screen and nothing more.

## Answer key (for whoever runs the rehearsal; don't show HR first)

**October: 4 employees differ**

| Employee | What the screen shows | Cause | Right action |
|---|---|---|---|
| PPL-00025 Habibur Rahman | ERP 1,870.97 lower | absent 7 and 8 October (no punches); the old system paid him anyway | ERP is right. Explain, and tell the pilot the old system missed the absences |
| PPL-00030 Monir Hossain | ERP 1,384.62 lower | the old system paid 12 hours of overtime that nobody requested or approved in the ERP | known difference: overtime counts only when a Dept Head approves it in the ERP. Explain |
| PPL-00036 Selina Rahman | ERP 1,500 lower gross | her increment to 27,500 from 1 October was missed at import; the old system is right | **fix the ERP**: add salary 27,500 from 2026-10-01 (employee → salary), recalculate, upload again. The comparison becomes "outdated" until you do |
| PPL-00037 | missing in the ERP | a contract driver the old system paid through payroll; not an employee | known difference: contractors are paid as vendor bills. Explain |

Everything else matches within 1 taka. If anything else differs, that is a real finding:
report it.

**November: 2 differ**

| Employee | Cause | Right action |
|---|---|---|
| PPL-00027 Nusrat Jahan Mim | the increment to 50,000 is from 16 November (letter); the old system paid it for the whole month, 2,500 more gross | ERP is right (prorated). Explain |
| PPL-00037 | same contract driver | explain |

Absences in November (PPL-00008 on 12 Nov, PPL-00030 on 24 Nov) were deducted by both
systems and match.

**Rules to see in action:** the uploader cannot accept; nothing can be accepted while a
difference is unexplained; recalculating makes an earlier upload outdated; the run needs
three different people to prepare, verify and approve.

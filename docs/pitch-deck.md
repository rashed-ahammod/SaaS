# Pitch Deck: Amar Office. AI does the work. Control is yours.

## Instructions for the slide generator

Build a PowerPoint (.pptx) deck from this file.

- **Length:** 9 slides for a 3-minute spoken pitch to competition judges.
- **On each slide:** use only the "On slide" text. Keep it short: a headline plus at most 4 bullets or 3 cards. No paragraphs.
- **Speaker notes:** put each slide's "Speaker notes (say this)" text in the PowerPoint speaker notes, word for word. The notes total about 430 words, which takes about 3 minutes to say.
- **Visuals:** follow each slide's "Visual" line. Use simple flat icons and diagrams. Don't use stock photos of people.
- **Style:** clean, modern, high contrast. Use deep green (#0B6E4F) as the main colour, a warm accent (#F2A541) for highlights, and white or near-white backgrounds. Use one sans-serif font throughout. Show large numbers in a big, bold style.
- **Placeholders:** keep text in [square brackets] exactly as written. The presenter fills these in before the event.
- **Ignore** the section "Claims to verify before presenting" at the end. It is for the presenter, not for the slides.

---

## Slide 1: Title  *(≈12 s)*

**On slide**
- Title: **Amar Office**
- Tagline: **AI does the work. Control is yours.**
- Subtitle: AI agents run people, payroll and books for Bangladeshi companies. Rules and audit keep them safe. A person approves.
- Footer: [Team name] · [Competition name] · International AI Builders Congress, InfraSphere track · [Date]

**Visual:** Logo area at the top. Below it, a thin row of four layer icons: Access · Records · Rules · Rails.

**Speaker notes (say this)**
Good morning, judges. We are [team name], and this is Amar Office. AI does the work, and control is yours: agents run a company's people, payroll and books, and every action is safe, recorded and approved by a person.

---

## Slide 2: The problem  *(≈25 s)*

**On slide**
- Headline: **Companies want AI to run payroll and books. Nobody can let it.**
- Card 1: **Payroll by hand.** Salary, tax and PF live in Excel, and one mistake reaches every employee.
- Card 2: **The law keeps changing.** The 2025–26 Labour Act amendments now cover office staff, and every rule change means rework.
- Card 3: **AI has no safe place to act.** An agent with direct access to money and records can do real damage, and nobody can prove what it did.
- Card 4: **Foreign software doesn't fit.** No VAT/Mushak, no BDT tax rules, no bKash.

**Visual:** Four cards in a 2×2 grid, each with a red "warning" icon. Card 3 is highlighted with the accent colour.

**Speaker notes (say this)**
Bangladeshi companies still run payroll in Excel, and the law keeps changing under them. They would love AI to do the work, but an AI agent with direct access to salaries and ledgers is a risk nobody can accept, because no one can prove what it did. And foreign software doesn't know Mushak VAT, our tax slabs or bKash.

---

## Slide 3: Our solution  *(≈22 s)*

**On slide**
- Headline: **One domain, run end to end: people → time → pay → books → tax**
- Four layers, one per row:
  - **Access:** chat is the front door
  - **Records:** one trusted record of staff, pay and books
  - **Rules:** Bangladesh labour and tax law as versioned data
  - **Rails:** payroll, bank and bKash files, VAT and tax deposits
- Footer line: Built on a complete ERP and CRM; we show only the domain AI operates.

**Visual:** A horizontal chain of five icons (People, Time, Pay, Books, Tax) above four stacked layer bars labelled Access, Records, Rules, Rails.

**Speaker notes (say this)**
We focus on one domain: a company's people, time, pay, books and tax, all under one body of law. Four layers make it infrastructure: chat as the way in, one trusted record, the law as versioned data, and the rails that actually move money. It sits on a full ERP and CRM we have already built.

---

## Slide 4: How AI acts safely  *(≈28 s)*

**On slide**
- Headline: **AI prepares. A person confirms. Everything is recorded.**
- Flow of four steps:
  1. **Agent proposes:** a stored proposal, nothing saved yet
  2. **Rules and permissions apply:** the same as for the user
  3. **Person confirms:** through the normal approval chain
  4. **Audit:** every step is recorded in a tamper-evident log
- Three guarantees:
  - No agent writes business data directly
  - Agents never exceed the user's rights
  - Numbers come from code, words come from AI

**Visual:** A left-to-right four-step flow with a lock icon between steps 1 and 3 and a chain-link icon on step 4.

**Speaker notes (say this)**
This is the heart of it. An agent never writes data. It creates a proposal. The user's own permissions and approval chain still apply, a person confirms, and the action lands in a tamper-evident audit log. Numbers always come from code, and the AI only explains them.

---

## Slide 5: Four agents, and an open door  *(≈30 s)*

**On slide**
- Headline: **Four agents on the infrastructure, and any agent can connect**
- **① Front door:** ask in chat; it drafts leave and expense requests, and you confirm
- **② Law updates:** when a rule pack changes, it shows exactly what changes for this company's payroll before you accept
- **③ Onboarding:** upload any staff Excel; it maps the columns and sets the company up
- **④ Operations briefs:** one clear line on every approval
- **MCP server:** outside agents such as Claude can read and prepare, but only a person confirms

**Visual:** Four agent tiles in a row, with a fifth wide tile below labelled "MCP: any agent, same rules" and a plug icon.

**Speaker notes (say this)**
Four agents run on it. One drafts leave and expense requests from a chat message. One explains a law change and shows the exact payroll impact before the Admin accepts. One turns any staff Excel into a working company. One writes a clear line on every approval. And through an MCP server, outside agents such as Claude can connect, with the same rules and the same human confirmation.

---

## Slide 6: Built with MCP, open to MCP  *(≈22 s)*

**On slide**
- Headline: **MCP at both ends**
- **While building:** [list the MCP servers actually used, e.g. Postgres, GitHub, Playwright] speed up schema work, reviews and testing
- **In the product:** our own MCP server exposes safe read and prepare tools
- **Proof we can show:** [number] logged MCP uses in `docs/mcp-usage-log.md`; a live demo of an outside agent drafting a request

**Visual:** Two columns, "Building" and "Product", joined by a plug icon in the middle. A small screenshot of the usage log is optional.

**Speaker notes (say this)**
We use MCP twice. While building, we connected [servers] to inspect the schema, review code and test as different roles, and we logged every use. In the product, we expose our own MCP server, so any agent can connect safely. You will see that in the demo.

---

## Slide 7: Business plan  *(≈20 s)*

**On slide**
- Headline: **Infrastructure revenue that grows with every employee**
- Target: corporate head offices with **50–1,000 staff**: IT, pharma and FMCG head offices, trading houses, NGOs and group HQs.
- Priced per active employee per month; **AI is included in every tier**, with usage quotas:

| Tier | Includes | Indicative price* |
| --- | --- | --- |
| **Core** | People, attendance, leave, payroll, AI agents | Tk [60] |
| **Business** | Core + accounts, bank, VAT, expense claims | Tk [120] |
| **Intelligent** | Business + more AI, automation, MCP access | Tk [200] |

- More revenue: setup and data-migration fees, on-premise licences for banks and large groups, extra AI credits.
- *Prices are indicative and will be validated in pilot interviews.

**Visual:** A three-column pricing table with the middle tier highlighted, and below it a row of small revenue-stream icons.

**Speaker notes (say this)**
We charge per employee per month, with AI agents included in every tier and quotas that rise with the plan. Setup fees, on-premise licences and extra AI credits come on top. Payroll is the anchor: once salaries run through a system, companies rarely switch, so revenue compounds as they hire.

---

## Slide 8: Progress and go-to-market  *(≈20 s)*

**On slide**
- Headline: **The foundation is built; the AI layer is what we are showing**
- Already built: **30+ modules, 50 database releases**: HR, payroll, finance, CRM, recruitment and performance, with a hash-chained audit log and row-level tenant isolation
- Built for this event: [proposal ledger · four agents · MCP server · AI actions screen] (tick only what is working)
- Go-to-market:
  - **Gate 1:** pilots run two parallel payrolls that must match their current one
  - **Gate 2:** a pilot closes a full month of accounts in the system
- Next: **[2–3] pilot companies**, then expand through HR and accountancy firm partners.

**Visual:** A horizontal roadmap with the foundation ticked green, the AI layer marked "now", and later phases greyed out.

**Speaker notes (say this)**
The foundation is built: more than thirty modules and fifty database releases, with a tamper-evident audit log and strict tenant isolation. For this event we added the AI layer you have just seen. Each pilot will run two payrolls in parallel with its current system, and they must match before go-live. Next: our first pilot companies.

---

## Slide 9: Closing  *(≈10 s)*

**On slide**
- Headline: **AI does the work. Control is yours.**
- Subline: Built in Bangladesh, for Bangladesh.
- Ask: **[What you are asking the judges or investors for, e.g. pilot introductions, funding amount or mentorship]**
- Contact: [Name] · [Email] · [Phone]

**Visual:** The same layout as the title slide, with the headline large and centred.

**Speaker notes (say this)**
AI does the work, and control is yours. Amar Office: built in Bangladesh, for Bangladesh. Thank you. We would be glad to take your questions.

---

## Timing summary

| Slide | Topic | Time |
| --- | --- | --- |
| 1 | Title | 0:12 |
| 2 | Problem | 0:25 |
| 3 | Solution | 0:22 |
| 4 | How AI acts safely | 0:28 |
| 5 | Agents and open door | 0:30 |
| 6 | MCP at both ends | 0:22 |
| 7 | Business plan | 0:20 |
| 8 | Progress and go-to-market | 0:20 |
| 9 | Closing | 0:10 |
| | **Total** | **≈3:10 (about 430 words)** |

---

## Claims to verify before presenting (not for the slides)

Every line below must be true on 26 December. If one is not, edit the slide, do not present it.
Status comes from `docs/build-brief.md`, section 9.

| Slide | Claim | Needs | True? |
| --- | --- | --- | --- |
| 4 | Agents never write business data; confirm required | B1 proposal ledger | [ ] |
| 4 | Every action in a tamper-evident log | Audit chain verifier reports no break; B6 AI actions screen | [ ] |
| 5 | Front-door agent drafts leave and expense requests | B2 | [ ] |
| 5 | Law-update agent shows exact payroll impact | B4 (or the fallback "affected employees": reword the slide) | [ ] |
| 5 | Excel onboarding sets up a company | B5 | [ ] |
| 5 | Approval briefs | B6 | [ ] |
| 5, 6 | MCP server works with an outside agent | B3 | [ ] |
| 6 | MCP servers used while building, with a count | `docs/mcp-usage-log.md` has real entries; fill the brackets | [ ] |
| 7 | AI included in every tier | B0 gateway change | [ ] |
| 8 | 30+ modules, 50 database releases | True today (34 module folders, 50 migrations) | [x] |

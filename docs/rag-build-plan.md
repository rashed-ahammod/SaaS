# RAG build plan

What the retrieval side of Amar Office is today, what the submission text claims, and what is
worth building to close the gap. Written as a working reference: each step names the files it
touches and what proves it done.

Checked against the tree at commit `c890412` (2026-12-14).

> **Where this work is scheduled.** The retrieval work is not a separate project: it lives inside
> `docs/ai-native-reshape-plan.md`, as tasks in **W0** (hybrid retrieval, AI-off ingest fallback)
> and **W1** (self-RAG, the `MAX_TURNS` raise, `<document>` tags). That plan holds the schedule
> and the marks; this one holds the reasoning and the detail. Scope is **two** build steps, not
> four techniques' worth of work — Agentic RAG is already built, and Contextual RAG is out of
> scope. Sections 3 and 4 below are kept in step with it.

---

## 1. What is actually built

A careful **keyword RAG with agentic retrieval**. No embeddings anywhere.

| Piece | Where | Notes |
|---|---|---|
| Tenant-scoped policy store | `backend/db/migrations/0016_ai.sql:76-105` | `ai_policy_documents`, `ai_policy_chunks`, both through `app_secure_tenant_table`, so RLS limits retrieval to the tenant |
| Heading-aware chunking | `backend/src/modules/ai/policies/chunking.ts` | `#{1,3}` headings start a section, long sections split at paragraph breaks, `MAX_CHARS = 1200`, heading kept on every chunk for citation |
| Bilingual index | `0016_ai.sql:99-104` | generated `tsvector` column: `to_tsvector('simple', …) || to_tsvector('english', …)`, GIN index. Bangla matches as written, English is stemmed |
| Search | `policies/policy-documents.service.ts` → `search()` | stop-worded terms OR'd, `ts_rank_cd` ranking, `limit = 4`, active documents only |
| Tokenizer / stop words | `policies/text.ts` | strips everything but `[a-z0-9]` and Bangla `U+0980-U+09FF` + joiners, so no search syntax can reach the query |
| Agentic retrieval | `assistant/assistant-tools.service.ts:36,83` | `search_policy` is a **tool**, not a fixed pre-prompt step. Gateway loop `MAX_TURNS = 4` (`gateway/ai-gateway.service.ts:53`), so the model can search several times per answer |
| Grounding rules | `assistant/prompts.ts:21,24` | answer only from excerpts, cite document + section, never fill gaps from general knowledge or BD law; excerpts declared data, not instructions |
| Generation | `config/config.ts:109` | `AI_MODEL` default `claude-opus-5-5`; system prompt prompt-cached at `gateway/anthropic.provider.ts:47` |
| Eval gate | `modules/ai/eval/` + `ai_release_gates` | must / may / must-not facts per case, Bangla digits normalised. `npm run ai:eval` opens or closes the gate |

### The real weakness

Postgres has **no Bangla stemmer**. The `simple` config is exact-form matching, so `ছুটি` does not
find `ছুটির`, and no paraphrase in either language retrieves anything. English gets stemming only.
This is the gap worth closing — the checkbox value is a side effect.

---

## 2. Claims in the submission text that are not built

Keep this list honest; a reviewer reading the repo will check it.

| Claim | Status |
|---|---|
| Contextual preamble per chunk, Claude-generated at ingest, document prompt-cached | **Not built.** `create()` chunks and inserts, no model call at ingest. The existing `cache_control` is on the system prompt at query time — a different thing |
| `gemini-embedding-001` behind a provider interface with a deterministic fake | **Not built.** No embedding code in `backend/src`. The pattern exists for the chat gateway (`gateway/fake.provider.ts`), not for embeddings |
| pgvector HNSW (cosine) on Supabase | **Not built.** No `vector` column, no extension, nothing |
| Hybrid full-text + vector fused by Reciprocal Rank Fusion | **Half.** `ts_rank_cd` and top-4 are real; there is no vector arm, so no fusion |
| Chunks wrapped in `<document>` tags | **Inaccurate.** Excerpts return as a JSON tool result. The data-not-instructions boundary is real, the tag is not. The header comment in `policy-documents.service.ts` is stale and should be corrected either way |

Of the four boxes ticked on the form — Vector Database, Hybrid Search, Agentic RAG, Self-RAG —
only **Agentic RAG** is true today.

---

## 3. The four techniques being integrated

The scope is fixed at **four techniques**: Hybrid Search, Vector Database, Agentic RAG and
Self-RAG. Agentic RAG is already built and Vector Database comes with Step 1, so there are
**two pieces of work** — roughly three days, scheduled in W0 and W1 of the reshape plan.

Why these four. The form caps techniques at four ticks, so the question is which four are
true for the least work. Step 1 alone makes two of them true (Vector Database and Hybrid
Search), Agentic RAG is already true, and Self-RAG is half a day of prompt and loop work in
files W1 is editing anyway. Three days, four ticks, full marks.

**Contextual RAG was dropped** after being in an earlier version of this plan. It is a real
accuracy lift, but it is the only retrieval step with a recurring token cost, it adds a day,
and with four boxes already ticked it earns nothing. Reconsider it after the submission.

**Query Rewriting / HyDE was dropped** too. It was worth doing while retrieval was
keyword-only, but `gemini-embedding-001` is multilingual: a Bangla question already embeds
near English content, so the cross-language gap HyDE was there to close is mostly closed by
Step 1 itself.

### Step 1 — Hybrid Search (keyword + vector, RRF-fused)  *(the big one; do this first)*

Fixes the Bangla morphology gap. Brings pgvector in as infrastructure.

- Migration: `CREATE EXTENSION vector`; add `embedding vector(768)` to `ai_policy_chunks`;
  HNSW index with `vector_cosine_ops`. Supabase free tier ships pgvector. Keep the column
  nullable so existing rows stay valid until backfilled.
- New `modules/ai/embeddings/` — `provider.ts` interface, `gemini.provider.ts`,
  `fake.provider.ts`. Mirror `gateway/fake.provider.ts` exactly: the fake must be
  **deterministic** (hash the text into a fixed vector) so offline tests never call out.
  `gemini-embedding-001` has a free tier and handles Bangla; it fits the zero-budget rule.
- `create()` embeds each chunk at ingest, in one batch call, and stores the vector.
- `search()` runs both arms in parallel and fuses with RRF (`1/(k + rank)`, k = 60), taking
  the top 4 from roughly 20 candidates per arm.
- Backfill script for documents ingested before this lands.

**Done when:** a Bangla paraphrase that returns nothing today returns the right section, and
the eval gate still passes with the fake provider offline.

### Step 1 extras (same workstream, don't forget)

- **AI-off fallback (reshape rule 4):** if the embedding provider fails at ingest, store the
  chunk with a null embedding and answer keyword-only; backfill later. Uploading a policy
  document must not need a live provider.
- **Tenant isolation:** the vector arm must run through the same RLS-scoped path. A raw
  similarity query that bypasses `app_secure_tenant_table` would cross tenants.

### Step 2 — Self-RAG (self-reflective retrieval)

The prompt already nudges a re-search; make the reflection explicit. After retrieval the model
judges whether the excerpts actually cover the question, then either searches again with
different words or says plainly that it is not in the company's policies. Prompt work plus a
small amount of loop logic, in the files reshape W1 is already editing.

Two things ship with it:

- **Raise `MAX_TURNS`** (`gateway/ai-gateway.service.ts:53`, currently 4). Reshape W1 adds
  `prepare_leave_request`, `prepare_expense_claim` and `list_my_pending_approvals` to the same
  loop. Search -> reflect -> search again -> prepare -> answer does not fit in four turns.
  Start at six and let the eval set decide.
- **`<document>` tags.** Wrap excerpts in `<document>` tags in the `search_policy` tool result
  instead of returning bare JSON, and fix the stale header comment in
  `policy-documents.service.ts` that already claims this. Ten minutes, and it makes a sentence
  of the architecture description true.

**Done when:** a question with no answer in the corpus reliably produces the "not in our
policies, ask HR" answer instead of a hedge, measured by must-not facts in the eval set.

### Already built — Agentic RAG

`search_policy` is exposed as a tool rather than a fixed pre-prompt step, and the gateway loop
allows several searches per answer with the prompt telling the model to try other words. Nothing
to build. Verify it still holds after Step 1 changes what `search()` returns, and after the
`MAX_TURNS` change.

### Deliberately out of scope

**Contextual RAG** — real accuracy lift, but the only step with a recurring token cost, worth a
day, and it earns no marks once four boxes are ticked. Revisit after the submission.
**Query Rewriting / HyDE** — mostly solved by multilingual embeddings.
**Rerankers** — Cohere and BGE are out on budget and hosting; an LLM reranker would be a fifth
technique for no gain.
**Graph RAG, Knowledge Graph, Late Chunking, CRAG** — HR policy documents are short, flat and
already heading-structured. There is no graph to traverse, and Late Chunking is actively
incompatible with heading-aware chunking.

---

## 4. The submission form

The retrieval section is worth **17 marks**: twelve for techniques (+3 each, **capped at four
ticks**) and five for the architecture description. Steps 1 and 2 take all seventeen.

**Tick exactly these four:**

> **Vector Database · Hybrid Search (Keyword + Vector) · Agentic RAG / Multi-step Retrieval · Self-RAG**

Naive RAG and Variable / Semantic Chunking also become true, but the cap is reached, so they are
spares. If the form must go in **before the work lands**, the honest ticks at that moment are
**Agentic RAG** and **Variable / Semantic Chunking** — the chunking is genuinely variable and
heading-aware, not fixed-size. Self-RAG must not be ticked until Step 2 ships.

**Rewrite the architecture description.** The current draft claims embeddings, pgvector, RRF and
`<document>` tags that are not in the tree. After Steps 1 and 2 all of that is true except the
contextual preamble — delete that one sentence and the paragraph is accurate. A judge reading
the repo will check, and five marks for an honest paragraph is the cheapest five on the form.

---
## 5. Constraints to respect while building

- **Zero budget.** Free tiers only — Supabase, Render, Vercel. Any embedding provider must
  have a usable free tier.
- **Offline tests.** Every provider needs a deterministic fake. Tests must never make a
  network call.
- **RLS is the isolation.** Vector search must run through the same tenant-scoped path; a raw
  similarity query that bypasses `app_secure_tenant_table` would cross tenants.
- **Run vitest from PowerShell** at `E:\SaaS`, not Git Bash — path casing makes edited files
  fail for no reason otherwise.
- **The eval gate is the proof.** Any retrieval change is measured by `npm run ai:eval`, not
  by eyeballing one answer.

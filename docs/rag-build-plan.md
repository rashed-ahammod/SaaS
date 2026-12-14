# RAG build plan

What the retrieval side of Amar Office is today, what the submission text claims, and what is
worth building to close the gap. Written as a working reference: each step names the files it
touches and what proves it done.

Checked against the tree at commit `c890412` (2026-12-14).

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

## 3. What is worth building, in order

### Step 1 — pgvector + hybrid retrieval + RRF  *(highest value; do this first)*

Fixes the Bangla morphology gap and makes two ticked boxes true.

- Migration: `CREATE EXTENSION vector`; add `embedding vector(768)` to `ai_policy_chunks`;
  HNSW index with `vector_cosine_ops`. Supabase free tier ships pgvector. Keep the column
  nullable so existing rows stay valid until backfilled.
- New `modules/ai/embeddings/` — `provider.ts` interface, `gemini.provider.ts`,
  `fake.provider.ts`. Mirror `gateway/fake.provider.ts` exactly: the fake must be
  **deterministic** (hash the text into a fixed vector) so offline tests never call out.
  `gemini-embedding-001` has a free tier and handles Bangla; it fits the zero-budget rule.
- `create()` embeds each chunk at ingest, in one batch call, and stores the vector.
- `search()` runs the two arms in parallel and fuses with RRF (`1/(k + rank)`, k = 60),
  keeping top 4 out of ~20 candidates per arm.
- Backfill script for documents ingested before this lands.

**Done when:** a Bangla paraphrase that returns nothing today returns the right section, and the
eval gate still passes with the fake provider offline.

### Step 2 — Query rewriting / HyDE  *(cheap, unusually valuable here)*

A Bangla question never fires the `english` stemmed config, so English-language policy documents
are hard to reach from a Bangla question. Rewrite the question into search keywords (both
languages) before retrieval. One gateway call, no schema change. Pairs well with Step 1 and
covers the cases vectors still miss.

**Done when:** Bangla-question / English-document eval cases pass.

### Step 3 — Self-RAG  *(loop logic only)*

The prompt already nudges a re-search; make the reflection explicit. After retrieval the model
judges whether the excerpts cover the question and either searches again with different words or
says plainly it is not in the company's policies. `MAX_TURNS = 4` already allows it, so this is
prompt plus a small amount of loop work.

**Done when:** a question with no answer in the corpus reliably produces the "not in our policies,
ask HR" answer instead of a hedge, measured by must-not facts in the eval set.

### Step 4 — Contextual RAG  *(optional; the one that spends tokens)*

Anthropic-style: Claude writes a one- or two-sentence situating preamble per chunk at ingest,
with the full document prompt-cached so it is billed roughly once per document. Real accuracy
lift, and it makes a fifth box honest — but it is the only step with a recurring token cost, so
weigh it against ingest volume.

**Done when:** preambles are stored on the chunk and included in both the embedding and the
tsvector.

### Step 5 — Reranker  *(only if a box is wanted)*

Skip Cohere and BGE — budget, and a hosted model there is nowhere to run. If wanted: retrieve
top 10 hybrid, have the existing gateway pick and order 4.

### Skip

**Graph RAG, Knowledge Graph, Late Chunking, CRAG.** HR policy documents are short, flat and
already heading-structured; there is no graph to traverse and nothing a long-document strategy
buys.

---

## 4. Constraints to respect while building

- **Zero budget.** Free tiers only — Supabase, Render, Vercel. Any embedding provider must have a
  usable free tier.
- **Offline tests.** Every provider needs a deterministic fake. Tests must never make a network
  call.
- **RLS is the isolation.** Vector search must run through the same tenant-scoped path; a raw
  similarity query that bypasses `app_secure_tenant_table` would cross tenants.
- **Run vitest from PowerShell** at `E:\SaaS`, not Git Bash — path casing makes edited files fail
  for no reason otherwise.
- **The eval gate is the proof.** Any retrieval change is measured by `npm run ai:eval`, not by
  eyeballing one answer.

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

## 3. The four techniques being integrated

The scope is fixed at **four**: Hybrid Search, Contextual RAG, Agentic RAG and Self-RAG.
One of them is already built, so there are three pieces of work.

Why these four. They are the least redundant set — a Vector Database is implied by Hybrid
Search and plain "chunk + embed + retrieve" is implied by all of it, so claiming those
separately says less about the system. Together these four cover the whole pipeline: how
chunks are prepared, how they are found, how the model decides to look again, and how it
checks what came back.

Query Rewriting / HyDE was considered and dropped. It was worth doing while retrieval was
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

### Step 2 — Contextual RAG (Anthropic-style preamble per chunk)

Claude writes a one- or two-sentence situating preamble for each chunk at ingest — what
document and section it came from, what it is about — with the full document prompt-cached so
it is billed roughly once per document rather than once per chunk.

- Extend `create()`: after `chunkPolicy()`, one gateway call per document with the body
  cached, returning a preamble per chunk.
- Store the preamble on `ai_policy_chunks` and include it in **both** the embedding input and
  the generated `tsvector`, so it helps both retrieval arms.
- Keep it behind the same fake-provider discipline; the deterministic fake returns a fixed
  preamble offline.
- This is the only step with a recurring token cost. Ingest volume is low — tenants upload
  policy documents rarely, not per request — so the cost stays small, but it is real.

**Done when:** preambles are stored, feed both arms, and the eval gate passes.

### Step 3 — Agentic RAG  *(already built; nothing to do)*

`search_policy` is exposed as a tool rather than a fixed pre-prompt step, the gateway loop
allows `MAX_TURNS = 4`, and the prompt instructs the model to search again with other words
when the first excerpts fall short. Verify it still holds after Steps 1 and 2 change what
`search()` returns, and leave it alone.

### Step 4 — Self-RAG (self-reflective retrieval)

The prompt already nudges a re-search; make the reflection explicit. After retrieval the model
judges whether the excerpts actually cover the question, then either searches again with
different words or says plainly that it is not in the company's policies. Prompt work plus a
small amount of loop logic — `MAX_TURNS = 4` already allows the extra round.

**Done when:** a question with no answer in the corpus reliably produces the "not in our
policies, ask HR" answer instead of a hedge, measured by must-not facts in the eval set.

### Deliberately out of scope

**Query Rewriting / HyDE** — see above; mostly solved by multilingual embeddings.
**Rerankers** — Cohere and BGE are out on budget and hosting; an LLM reranker would add a
fifth technique for no gain.
**Graph RAG, Knowledge Graph, Late Chunking, CRAG** — HR policy documents are short, flat and
already heading-structured. There is no graph to traverse, and Late Chunking is actively
incompatible with the heading-aware, preamble-per-chunk approach.

---

## 4. The submission form

The form caps retrieval techniques at **+12, which is four ticks** — a fifth earns nothing.
When all of the above is done, tick exactly:

> **Contextual RAG · Hybrid Search · Agentic RAG / Multi-step Retrieval · Self-RAG**

Several other boxes also become true (Vector Database, Naive RAG, Variable / Semantic
Chunking) but they are redundant with the four above and worth no extra points.

If the form has to go in **before the build is finished**, the honest ticks at that moment are
**Agentic RAG** and **Variable / Semantic Chunking** — the chunking is genuinely variable and
structure-aware, not fixed-size, so that one is true today. Self-RAG must not be ticked until
Step 4 ships.

The architecture description needs rewriting alongside this: the current text claims
embeddings, pgvector, RRF and `<document>` tags that do not exist yet, and a reviewer reading
the repo will check.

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

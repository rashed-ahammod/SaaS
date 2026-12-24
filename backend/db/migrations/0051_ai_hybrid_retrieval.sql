-- Hybrid retrieval for the policy assistant (reshape plan W0): the keyword arm
-- that already exists gains a vector arm, and search() fuses the two with
-- Reciprocal Rank Fusion.
--
-- pgvector is not a "trusted" extension, so erp_owner (which runs migrations and
-- is not a superuser) usually cannot install it. It must already be there:
--   Supabase   enable "vector" once in the dashboard, or `CREATE EXTENSION vector;`
--              as the postgres role
--   local dev  `npm run db:setup` tries, as the superuser, when the server has
--              the extension available
-- Where it is missing, the embedding is stored as a plain real[] and compared by
-- hand. Both paths are reached through the same two functions, so the
-- application SQL is identical and nothing in the app knows which one it has:
--
--   ai_embedding_value(text)              the column value for an embedding
--   ai_embedding_distance(column, text)   cosine distance, 0 = same direction
--
-- An embedding travels as text in pgvector's own form, '[0.1,0.2,...]'.

-- Install it if this server happens to allow it (a superuser, or a managed
-- database that marks it trusted); carry on either way.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS vector;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pgvector is not installed and could not be installed here (%): embeddings will be stored as real[] and compared without an index.', sqlerrm;
END
$$;

DO $$
DECLARE
  has_vector boolean := EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector');
BEGIN
  IF has_vector THEN
    -- 768 dimensions: gemini-embedding-001 truncated to its recommended size.
    ALTER TABLE ai_policy_chunks ADD COLUMN embedding vector(768);

    -- Cosine, because the embeddings are normalised and direction is what matters.
    CREATE INDEX ai_policy_chunks_embedding
      ON ai_policy_chunks USING hnsw (embedding vector_cosine_ops);

    CREATE FUNCTION ai_embedding_value(embedding_text text) RETURNS vector
      LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
      AS $f$ SELECT embedding_text::vector $f$;

    -- A plain SQL function the planner inlines, so the HNSW index is still used.
    CREATE FUNCTION ai_embedding_distance(stored vector, query_text text)
      RETURNS double precision
      LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
      AS $f$ SELECT stored <=> query_text::vector $f$;
  ELSE
    ALTER TABLE ai_policy_chunks ADD COLUMN embedding real[];

    CREATE FUNCTION ai_embedding_value(embedding_text text) RETURNS real[]
      LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
      AS $f$ SELECT translate(embedding_text, '[]', '{}')::real[] $f$;

    -- The same cosine distance, computed over the array. No index: a tenant's
    -- policy documents are a few hundred chunks, so the scan is immediate.
    CREATE FUNCTION ai_embedding_distance(stored real[], query_text text)
      RETURNS double precision
      LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
      AS $f$
        SELECT CASE
                 WHEN sum(a.v * a.v) = 0 OR sum(b.v * b.v) = 0 THEN 1
                 ELSE 1 - sum(a.v * b.v) / (sqrt(sum(a.v * a.v)) * sqrt(sum(b.v * b.v)))
               END
        FROM unnest(stored) WITH ORDINALITY AS a(v, i)
        JOIN unnest(translate(query_text, '[]', '{}')::real[]) WITH ORDINALITY AS b(v, i)
          ON a.i = b.i
      $f$;
  END IF;
END
$$;

-- The backfill script and re-embedding write the column on existing rows.
GRANT UPDATE ON ai_policy_chunks TO erp_app;

import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Auto-create tables on first use
let initialized = false;
async function ensureTable() {
  if (initialized) return;

  // Papers table (base schema for fresh installs)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS papers (
      id TEXT PRIMARY KEY,
      title TEXT,
      html TEXT NOT NULL,
      markdown TEXT NOT NULL,
      authors TEXT,
      year INTEGER,
      venue TEXT,
      abstract TEXT,
      search_vec tsvector,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      last_opened_at TIMESTAMPTZ
    )
  `);

  // Migration: add columns if they don't exist (for existing DBs)
  // This MUST run before trigger/index setup since old tables lack these columns
  const cols = ['authors TEXT', 'year INTEGER', 'venue TEXT', 'abstract TEXT', 'search_vec tsvector', 'last_opened_at TIMESTAMPTZ'];
  for (const col of cols) {
    await pool.query(`
      DO $$ BEGIN
        ALTER TABLE papers ADD COLUMN ${col};
      EXCEPTION WHEN duplicate_column THEN NULL;
      END $$
    `);
  }

  // FTS trigger function and trigger (safe now that search_vec column exists)
  await pool.query(`
    CREATE OR REPLACE FUNCTION papers_search_vec_update() RETURNS trigger AS $$
    BEGIN
      NEW.search_vec :=
        setweight(to_tsvector('english', coalesce(NEW.title, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(NEW.authors, '')), 'B') ||
        setweight(to_tsvector('english', coalesce(NEW.abstract, '')), 'C') ||
        setweight(to_tsvector('english', coalesce(NEW.venue, '')), 'D');
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);

  await pool.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgname = 'papers_search_vec_trigger'
      ) THEN
        CREATE TRIGGER papers_search_vec_trigger
          BEFORE INSERT OR UPDATE ON papers
          FOR EACH ROW EXECUTE FUNCTION papers_search_vec_update();
      END IF;
    END $$
  `);

  // GIN index for FTS
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_papers_search_vec ON papers USING GIN (search_vec)
  `);

  // Backfill search_vec for existing rows that have null search_vec
  await pool.query(`
    UPDATE papers SET title = title WHERE search_vec IS NULL
  `);

  // Chats table - links to papers, optionally to a highlighted text region
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
      title TEXT,
      highlight_text TEXT,
      highlight_anchor TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Chat messages
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id SERIAL PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Cache usage logs for observability
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cache_logs (
      id SERIAL PRIMARY KEY,
      paper_id TEXT REFERENCES papers(id) ON DELETE SET NULL,
      chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL,
      cache_creation_input_tokens INTEGER DEFAULT 0,
      cache_read_input_tokens INTEGER DEFAULT 0,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Ingestion queue for bulk/URL-based paper ingestion
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ingestion_queue (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      source_url TEXT NOT NULL,
      filename TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT,
      paper_id TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Add metadata columns if they don't exist (migration for existing DBs)
  for (const col of [
    ["parsed_title", "TEXT"],
    ["parsed_authors", "TEXT"],
    ["parsed_year", "INTEGER"],
  ]) {
    await pool.query(`
      ALTER TABLE ingestion_queue ADD COLUMN IF NOT EXISTS ${col[0]} ${col[1]}
    `);
  }

  // Startup recovery: reset items stuck in active states back to pending
  await pool.query(`
    UPDATE ingestion_queue
    SET status = 'pending', updated_at = NOW()
    WHERE status IN ('downloading', 'converting', 'extracting')
  `);

  // Diagrams table — stores generated HTML diagrams linked to papers/chats
  await pool.query(`
    CREATE TABLE IF NOT EXISTS diagrams (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
      chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      description TEXT,
      body_html TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  initialized = true;
}

// ─── Papers ───────────────────────────────────────────────────────────

export interface PaperMetadata {
  authors?: string;
  year?: number;
  venue?: string;
  abstract?: string;
}

export async function savePaper(
  id: string,
  title: string,
  html: string,
  markdown: string,
  metadata?: PaperMetadata
) {
  await ensureTable();
  await pool.query(
    `INSERT INTO papers (id, title, html, markdown, authors, year, venue, abstract)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO UPDATE SET
       html = EXCLUDED.html,
       markdown = EXCLUDED.markdown,
       title = EXCLUDED.title,
       authors = COALESCE(EXCLUDED.authors, papers.authors),
       year = COALESCE(EXCLUDED.year, papers.year),
       venue = COALESCE(EXCLUDED.venue, papers.venue),
       abstract = COALESCE(EXCLUDED.abstract, papers.abstract)`,
    [
      id,
      title,
      html,
      markdown,
      metadata?.authors ?? null,
      metadata?.year ?? null,
      metadata?.venue ?? null,
      metadata?.abstract ?? null,
    ]
  );
}

export async function getPaperHtml(id: string): Promise<string | null> {
  await ensureTable();
  const res = await pool.query("SELECT html FROM papers WHERE id = $1", [id]);
  return res.rows[0]?.html ?? null;
}

export async function getPaperMarkdown(id: string): Promise<string | null> {
  await ensureTable();
  const res = await pool.query("SELECT markdown FROM papers WHERE id = $1", [id]);
  return res.rows[0]?.markdown ?? null;
}

export interface PaperRow {
  id: string;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  abstract: string | null;
  created_at: string;
  last_opened_at: string | null;
}

export async function listPapers(
  sort: string = "created_at",
  order: string = "desc"
): Promise<PaperRow[]> {
  await ensureTable();
  const allowedSorts: Record<string, string> = {
    created_at: "created_at",
    title: "title",
    year: "year",
    authors: "authors",
    venue: "venue",
    last_opened_at: "last_opened_at",
  };
  const sortCol = allowedSorts[sort] || "created_at";
  const sortOrder = order === "asc" ? "ASC" : "DESC";
  const res = await pool.query(
    `SELECT id, title, authors, year, venue, abstract, created_at, last_opened_at
     FROM papers ORDER BY ${sortCol} ${sortOrder} NULLS LAST`
  );
  return res.rows;
}

export interface PaperWithQueueRow extends PaperRow {
  ingestion_status?: 'pending' | 'downloading' | 'converting' | 'extracting' | 'failed' | null;
  ingestion_error?: string | null;
}

export async function listPapersWithQueue(
  sort: string = "created_at",
  order: string = "desc"
): Promise<PaperWithQueueRow[]> {
  await ensureTable();
  const allowedSorts: Record<string, string> = {
    created_at: "created_at",
    title: "title",
    year: "year",
    authors: "authors",
    venue: "venue",
    last_opened_at: "last_opened_at",
  };
  const sortCol = allowedSorts[sort] || "created_at";
  const sortOrder = order === "asc" ? "ASC" : "DESC";
  const res = await pool.query(
    `SELECT id, title, authors, year, venue, abstract, created_at, last_opened_at,
            NULL::text AS ingestion_status, NULL::text AS ingestion_error
     FROM papers
     UNION ALL
     SELECT id, COALESCE(parsed_title, filename) AS title,
            parsed_authors AS authors, parsed_year AS year,
            NULL AS venue, NULL AS abstract, created_at, NULL::timestamptz AS last_opened_at,
            status AS ingestion_status, error AS ingestion_error
     FROM ingestion_queue
     WHERE status != 'complete'
     ORDER BY ${sortCol} ${sortOrder} NULLS LAST`
  );
  return res.rows;
}

export async function searchPapers(query: string): Promise<PaperRow[]> {
  await ensureTable();
  const res = await pool.query(
    `SELECT id, title, authors, year, venue, abstract, created_at, last_opened_at,
            NULL::text AS ingestion_status, NULL::text AS ingestion_error,
            CASE WHEN search_vec @@ websearch_to_tsquery('english', $1)
                 THEN ts_rank(search_vec, websearch_to_tsquery('english', $1))
                 ELSE 0
            END AS rank
     FROM papers
     ORDER BY rank DESC, created_at DESC`,
    [query]
  );
  return res.rows;
}

export async function updatePaperMetadata(
  id: string,
  metadata: PaperMetadata
): Promise<void> {
  await ensureTable();
  await pool.query(
    `UPDATE papers SET
       authors = COALESCE($2, authors),
       year = COALESCE($3, year),
       venue = COALESCE($4, venue),
       abstract = COALESCE($5, abstract)
     WHERE id = $1`,
    [id, metadata.authors ?? null, metadata.year ?? null, metadata.venue ?? null, metadata.abstract ?? null]
  );
}

export async function touchPaperOpened(id: string): Promise<void> {
  await ensureTable();
  await pool.query(
    `UPDATE papers SET last_opened_at = NOW() WHERE id = $1`,
    [id]
  );
}

export async function deletePaper(id: string): Promise<boolean> {
  await ensureTable();
  const res = await pool.query(`DELETE FROM papers WHERE id = $1`, [id]);
  return (res.rowCount ?? 0) > 0;
}

export async function getPapersNeedingMetadata(): Promise<
  { id: string; markdown: string }[]
> {
  await ensureTable();
  const res = await pool.query(
    `SELECT id, markdown FROM papers WHERE authors IS NULL OR year IS NULL LIMIT 20`
  );
  return res.rows;
}

// ─── Chats ────────────────────────────────────────────────────────────

export interface ChatRow {
  id: string;
  paper_id: string;
  title: string | null;
  highlight_text: string | null;
  highlight_anchor: string | null;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export async function createChat(
  paperId: string,
  title: string,
  highlightText?: string,
  highlightAnchor?: string
): Promise<string> {
  await ensureTable();
  const res = await pool.query(
    `INSERT INTO chats (id, paper_id, title, highlight_text, highlight_anchor)
     VALUES (gen_random_uuid()::text, $1, $2, $3, $4)
     RETURNING id`,
    [paperId, title, highlightText ?? null, highlightAnchor ?? null]
  );
  return res.rows[0].id;
}

export async function listChats(paperId: string): Promise<ChatRow[]> {
  await ensureTable();
  const res = await pool.query(
    `SELECT c.id, c.paper_id, c.title, c.highlight_text, c.highlight_anchor,
            c.created_at, c.updated_at,
            COUNT(m.id)::int AS message_count
     FROM chats c
     LEFT JOIN chat_messages m ON m.chat_id = c.id
     WHERE c.paper_id = $1
     GROUP BY c.id
     ORDER BY c.updated_at DESC`,
    [paperId]
  );
  return res.rows;
}

export async function getChatMessages(
  chatId: string
): Promise<{ id: number; role: string; content: string; created_at: string }[]> {
  await ensureTable();
  const res = await pool.query(
    `SELECT id, role, content, created_at FROM chat_messages
     WHERE chat_id = $1 ORDER BY created_at ASC, id ASC`,
    [chatId]
  );
  return res.rows;
}

export async function addChatMessage(
  chatId: string,
  role: string,
  content: string
): Promise<void> {
  await ensureTable();
  await pool.query(
    `INSERT INTO chat_messages (chat_id, role, content) VALUES ($1, $2, $3)`,
    [chatId, role, content]
  );
  await pool.query(
    `UPDATE chats SET updated_at = NOW() WHERE id = $1`,
    [chatId]
  );
}

// ─── Ingestion Queue ──────────────────────────────────────────────────

export interface QueueItem {
  id: string;
  source_url: string;
  filename: string;
  status: string;
  error: string | null;
  paper_id: string | null;
  retry_count: number;
  max_retries: number;
  created_at: string;
  updated_at: string;
}

export async function addToQueue(
  sourceUrl: string,
  filename: string,
  meta?: { title?: string; authors?: string; year?: number }
): Promise<QueueItem> {
  await ensureTable();
  const res = await pool.query(
    `INSERT INTO ingestion_queue (source_url, filename, parsed_title, parsed_authors, parsed_year)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [sourceUrl, filename, meta?.title ?? null, meta?.authors ?? null, meta?.year ?? null]
  );
  return res.rows[0];
}

export async function addBatchToQueue(
  items: { url: string; filename: string }[]
): Promise<QueueItem[]> {
  await ensureTable();
  if (items.length === 0) return [];
  // Build a single multi-row INSERT
  const values: string[] = [];
  const params: string[] = [];
  items.forEach((item, i) => {
    const offset = i * 2;
    values.push(`($${offset + 1}, $${offset + 2})`);
    params.push(item.url, item.filename);
  });
  const res = await pool.query(
    `INSERT INTO ingestion_queue (source_url, filename)
     VALUES ${values.join(", ")} RETURNING *`,
    params
  );
  return res.rows;
}

export async function getNextPendingItem(): Promise<QueueItem | null> {
  const items = await getNextPendingItems(1);
  return items[0] ?? null;
}

export async function getNextPendingItems(limit: number): Promise<QueueItem[]> {
  await ensureTable();
  const res = await pool.query(
    `UPDATE ingestion_queue
     SET status = 'downloading', updated_at = NOW()
     WHERE id = ANY(
       SELECT id FROM ingestion_queue
       WHERE status = 'pending'
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING *`,
    [limit]
  );
  return res.rows;
}

export async function updateQueueItemStatus(
  id: string,
  status: string,
  error?: string,
  paperId?: string
): Promise<void> {
  await ensureTable();
  if (status === "pending" && error) {
    // Retry: increment retry_count, keep the error message
    await pool.query(
      `UPDATE ingestion_queue
       SET status = 'pending', error = $2, retry_count = retry_count + 1, updated_at = NOW()
       WHERE id = $1`,
      [id, error]
    );
  } else {
    await pool.query(
      `UPDATE ingestion_queue
       SET status = $2, error = $3, paper_id = COALESCE($4, paper_id), updated_at = NOW()
       WHERE id = $1`,
      [id, status, error ?? null, paperId ?? null]
    );
  }
}

export async function updateQueueItemMetadata(
  id: string,
  meta: { title?: string; authors?: string; year?: number }
): Promise<void> {
  await ensureTable();
  await pool.query(
    `UPDATE ingestion_queue
     SET parsed_title = COALESCE($2, parsed_title),
         parsed_authors = COALESCE($3, parsed_authors),
         parsed_year = COALESCE($4, parsed_year),
         updated_at = NOW()
     WHERE id = $1`,
    [id, meta.title ?? null, meta.authors ?? null, meta.year ?? null]
  );
}

export async function getQueueItems(): Promise<QueueItem[]> {
  await ensureTable();
  const res = await pool.query(
    `SELECT * FROM ingestion_queue ORDER BY created_at DESC`
  );
  return res.rows;
}

export async function retryFailedItems(): Promise<number> {
  await ensureTable();
  const res = await pool.query(
    `UPDATE ingestion_queue
     SET status = 'pending', updated_at = NOW()
     WHERE status = 'failed' AND retry_count < max_retries
     RETURNING id`
  );
  return res.rows.length;
}

export async function clearCompletedItems(): Promise<number> {
  await ensureTable();
  const res = await pool.query(
    `DELETE FROM ingestion_queue WHERE status = 'complete' RETURNING id`
  );
  return res.rows.length;
}

export async function recoverStuckItems(): Promise<number> {
  await ensureTable();
  const res = await pool.query(
    `UPDATE ingestion_queue
     SET status = 'pending', updated_at = NOW()
     WHERE status IN ('downloading', 'converting', 'extracting')
       AND updated_at < NOW() - INTERVAL '10 minutes'
     RETURNING id`
  );
  if (res.rows.length > 0) {
    console.log(`[Ingest] Recovered ${res.rows.length} stuck items`);
  }
  return res.rows.length;
}

// ─── Diagrams ─────────────────────────────────────────────────────────

export async function saveDiagram(
  paperId: string,
  chatId: string | null,
  title: string,
  description: string,
  bodyHtml: string
): Promise<string> {
  await ensureTable();
  const res = await pool.query(
    `INSERT INTO diagrams (paper_id, chat_id, title, description, body_html)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [paperId, chatId, title, description, bodyHtml]
  );
  return res.rows[0].id;
}

export async function getDiagram(
  id: string
): Promise<{
  id: string;
  title: string;
  description: string;
  body_html: string;
  paper_id: string;
} | null> {
  await ensureTable();
  const res = await pool.query(
    `SELECT id, title, description, body_html, paper_id FROM diagrams WHERE id = $1`,
    [id]
  );
  return res.rows[0] ?? null;
}

// ─── Cache Logs ───────────────────────────────────────────────────────

export async function logCacheUsage(
  paperId: string,
  chatId: string | null,
  cacheCreationInputTokens: number,
  cacheReadInputTokens: number,
  inputTokens: number,
  outputTokens: number
): Promise<void> {
  await ensureTable();
  await pool.query(
    `INSERT INTO cache_logs (paper_id, chat_id, cache_creation_input_tokens, cache_read_input_tokens, input_tokens, output_tokens)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [paperId, chatId, cacheCreationInputTokens, cacheReadInputTokens, inputTokens, outputTokens]
  );
}

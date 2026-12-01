import initSqlJs, { type Database } from 'sql.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import type {
  ArtifactHistorySummary,
  ArtifactItem,
  MemoryFact,
} from '../shared/ipc';

const require = createRequire(import.meta.url);
const MAX_HISTORY_ITEMS = 250;

function extractArtifactPreview(artifact: ArtifactItem): string {
  switch (artifact.kind) {
    case 'search':
      return artifact.markdown.replace(/[#*_`>-]/g, '').trim().slice(0, 140) || artifact.query;
    case 'mermaid':
      return artifact.description || artifact.code.split('\n').slice(0, 2).join(' · ').slice(0, 140);
    case 'note':
      return artifact.note.preview || artifact.note.filename;
    case 'markdown':
      return (
        artifact.subtitle ||
        artifact.markdown.replace(/[#*_`>-]/g, '').trim().slice(0, 140) ||
        artifact.title
      );
    case 'chart':
      return (
        artifact.summary ||
        `${artifact.chartType.toUpperCase()} chart · ${artifact.data.length} points`
      );
    case 'terminal':
      return `PS> ${artifact.command}`.slice(0, 140);
    case 'diff':
      return `${artifact.status.toUpperCase()} · ${artifact.summary || artifact.filePath}`.slice(
        0,
        140,
      );
    case 'image':
      return artifact.caption || 'Captured / displayed image';
    case 'studio':
      return artifact.focusedImageId
        ? `Opened Photo #${artifact.focusedImageId}`
        : `Image Studio · ${artifact.images.length} images`;
    default:
      return artifact.title;
  }
}

function serializeArtifactForDb(artifact: ArtifactItem): string {
  // Keep studio history entries lightweight (live images reload from ImageStore on reopen)
  if (artifact.kind === 'studio') {
    return JSON.stringify({
      ...artifact,
      images: [],
      referenceDataUrl: null,
    });
  }
  return JSON.stringify(artifact);
}

export class MemoryStore {
  private readonly dbPath: string;
  private db: Database | null = null;
  private initPromise: Promise<Database> | null = null;
  private saveChain: Promise<void> = Promise.resolve();

  constructor(projectRoot: string) {
    this.dbPath = resolve(projectRoot, 'data', 'ricky_memory.db');
  }

  public getDatabasePath(): string {
    return this.dbPath;
  }

  private async ensureDb(): Promise<Database> {
    if (this.db) return this.db;
    if (!this.initPromise) {
      this.initPromise = this.loadDatabase();
    }
    this.db = await this.initPromise;
    return this.db;
  }

  private async loadDatabase(): Promise<Database> {
    await mkdir(dirname(this.dbPath), { recursive: true });
    const rawWasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
    const wasmPath = rawWasmPath.includes('app.asar') && !rawWasmPath.includes('app.asar.unpacked')
      ? rawWasmPath.replace('app.asar', 'app.asar.unpacked')
      : rawWasmPath;
    const SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });

    let database: Database;
    try {
      const fileBuffer = await readFile(this.dbPath);
      database = new SQL.Database(new Uint8Array(fileBuffer));
    } catch {
      database = new SQL.Database();
    }

    database.run(`
      CREATE TABLE IF NOT EXISTS facts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL DEFAULT 'general',
        fact_key TEXT NOT NULL,
        fact_value TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_facts_key_lower ON facts(lower(fact_key));

      CREATE TABLE IF NOT EXISTS artifact_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        artifact_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        preview TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_artifact_history_created ON artifact_history(created_at DESC);
    `);

    // Ensure the database file exists on disk right away
    await writeFile(this.dbPath, Buffer.from(database.export()));
    return database;
  }

  private async persist(db: Database): Promise<void> {
    const data = Buffer.from(db.export());
    this.saveChain = this.saveChain
      .then(async () => {
        await mkdir(dirname(this.dbPath), { recursive: true });
        await writeFile(this.dbPath, data);
      })
      .catch((err) => {
        console.error('[MemoryStore] Failed to persist SQLite DB:', err);
      });
    await this.saveChain;
  }

  public async init(): Promise<void> {
    await this.ensureDb();
  }

  public async rememberFact(
    key: string,
    value: string,
    category = 'general',
  ): Promise<MemoryFact> {
    const db = await this.ensureDb();
    const cleanKey = key.trim();
    const cleanValue = value.trim();
    const cleanCategory = category.trim() || 'general';
    const now = new Date().toISOString();

    const existingStmt = db.prepare(
      'SELECT id, created_at FROM facts WHERE lower(fact_key) = lower(?) LIMIT 1',
    );
    existingStmt.bind([cleanKey]);
    const hasExisting = existingStmt.step();
    const existingRow = hasExisting ? existingStmt.getAsObject() : null;
    existingStmt.free();

    let id: number;
    let createdAt = now;

    if (existingRow && typeof existingRow.id === 'number') {
      id = existingRow.id;
      createdAt = String(existingRow.created_at ?? now);
      db.run(
        'UPDATE facts SET category = ?, fact_key = ?, fact_value = ?, updated_at = ? WHERE id = ?',
        [cleanCategory, cleanKey, cleanValue, now, id],
      );
    } else {
      db.run(
        'INSERT INTO facts (category, fact_key, fact_value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [cleanCategory, cleanKey, cleanValue, now, now],
      );
      const idRes = db.exec('SELECT last_insert_rowid() AS id');
      id = Number(idRes[0]?.values[0]?.[0] ?? 0);
    }

    await this.persist(db);

    return {
      id,
      category: cleanCategory,
      key: cleanKey,
      value: cleanValue,
      createdAt,
      updatedAt: now,
    };
  }

  public async recallFacts(query?: string, limit = 50): Promise<MemoryFact[]> {
    const db = await this.ensureDb();
    const trimmed = query?.trim();
    const facts: MemoryFact[] = [];

    const stmt = trimmed
      ? db.prepare(
          `SELECT id, category, fact_key, fact_value, created_at, updated_at
           FROM facts
           WHERE lower(fact_key) LIKE lower(?) OR lower(fact_value) LIKE lower(?) OR lower(category) LIKE lower(?)
           ORDER BY updated_at DESC
           LIMIT ?`,
        )
      : db.prepare(
          `SELECT id, category, fact_key, fact_value, created_at, updated_at
           FROM facts
           ORDER BY updated_at DESC
           LIMIT ?`,
        );

    if (trimmed) {
      const pattern = `%${trimmed}%`;
      stmt.bind([pattern, pattern, pattern, limit]);
    } else {
      stmt.bind([limit]);
    }

    while (stmt.step()) {
      const row = stmt.getAsObject();
      facts.push({
        id: Number(row.id),
        category: String(row.category ?? 'general'),
        key: String(row.fact_key ?? ''),
        value: String(row.fact_value ?? ''),
        createdAt: String(row.created_at ?? ''),
        updatedAt: String(row.updated_at ?? ''),
      });
    }
    stmt.free();

    return facts;
  }

  public async deleteFact(id: number): Promise<boolean> {
    const db = await this.ensureDb();
    db.run('DELETE FROM facts WHERE id = ?', [id]);
    const changed = db.getRowsModified() > 0;
    if (changed) {
      await this.persist(db);
    }
    return changed;
  }

  public async formatFactsForSystemPrompt(limit = 30): Promise<string> {
    const facts = await this.recallFacts(undefined, limit);
    if (facts.length === 0) return '';

    const lines = facts.map(
      (f) => `- [${f.category}] ${f.key}: ${f.value}`,
    );
    return `\n\n[PERSISTENT USER MEMORY FROM /data/ricky_memory.db — use naturally without announcing unless asked]\n${lines.join('\n')}`;
  }

  public async recordArtifact(artifact: ArtifactItem): Promise<boolean> {
    // Skip navigation-only views so History stays clean and meaningful
    if (
      artifact.kind === 'menu' ||
      artifact.kind === 'notes-list' ||
      artifact.kind === 'history'
    ) {
      return false;
    }

    const db = await this.ensureDb();
    const preview = extractArtifactPreview(artifact);
    const payloadJson = serializeArtifactForDb(artifact);
    const createdAt = artifact.updatedAt || new Date().toISOString();

    db.run(
      `INSERT OR REPLACE INTO artifact_history (artifact_id, kind, title, preview, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [artifact.id, artifact.kind, artifact.title, preview, payloadJson, createdAt],
    );

    // Prune oldest records past MAX_HISTORY_ITEMS
    db.run(
      `DELETE FROM artifact_history
       WHERE id NOT IN (
         SELECT id FROM artifact_history ORDER BY created_at DESC LIMIT ?
       )`,
      [MAX_HISTORY_ITEMS],
    );

    await this.persist(db);
    return true;
  }

  public async searchHistory(
    query?: string,
    limit = 60,
  ): Promise<ArtifactHistorySummary[]> {
    const db = await this.ensureDb();
    const trimmed = query?.trim();
    const items: ArtifactHistorySummary[] = [];

    const stmt = trimmed
      ? db.prepare(
          `SELECT id, artifact_id, kind, title, preview, created_at
           FROM artifact_history
           WHERE lower(title) LIKE lower(?) OR lower(preview) LIKE lower(?) OR lower(kind) LIKE lower(?)
           ORDER BY created_at DESC
           LIMIT ?`,
        )
      : db.prepare(
          `SELECT id, artifact_id, kind, title, preview, created_at
           FROM artifact_history
           ORDER BY created_at DESC
           LIMIT ?`,
        );

    if (trimmed) {
      const pattern = `%${trimmed}%`;
      stmt.bind([pattern, pattern, pattern, limit]);
    } else {
      stmt.bind([limit]);
    }

    while (stmt.step()) {
      const row = stmt.getAsObject();
      items.push({
        id: Number(row.id),
        artifactId: String(row.artifact_id ?? ''),
        kind: String(row.kind ?? 'markdown') as ArtifactItem['kind'],
        title: String(row.title ?? 'Artifact'),
        preview: String(row.preview ?? ''),
        createdAt: String(row.created_at ?? ''),
      });
    }
    stmt.free();

    return items;
  }

  public async getHistoryArtifact(historyId: number): Promise<ArtifactItem | null> {
    const db = await this.ensureDb();
    const stmt = db.prepare(
      'SELECT payload_json FROM artifact_history WHERE id = ? LIMIT 1',
    );
    stmt.bind([historyId]);
    const found = stmt.step();
    const row = found ? stmt.getAsObject() : null;
    stmt.free();

    if (!row || typeof row.payload_json !== 'string') {
      return null;
    }

    try {
      return JSON.parse(row.payload_json) as ArtifactItem;
    } catch {
      return null;
    }
  }

  public async deleteHistoryItem(historyId: number): Promise<boolean> {
    const db = await this.ensureDb();
    db.run('DELETE FROM artifact_history WHERE id = ?', [historyId]);
    const changed = db.getRowsModified() > 0;
    if (changed) {
      await this.persist(db);
    }
    return changed;
  }

  public close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors
      }
      this.db = null;
      this.initPromise = null;
    }
  }
}

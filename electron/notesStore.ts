import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { NoteDetail, NoteSummary } from '../shared/ipc';

export class NotesStore {
  private readonly notesDir: string;

  constructor(projectRoot: string) {
    this.notesDir = resolve(projectRoot, 'notes');
  }

  public getDirectory(): string {
    return this.notesDir;
  }

  private async ensureDir(): Promise<void> {
    await mkdir(this.notesDir, { recursive: true });
  }

  private slugify(title: string): string {
    const cleaned = title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-_]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return cleaned.slice(0, 64) || `note-${Date.now()}`;
  }

  private resolveSafeFilename(filename: string): string {
    const base = basename(filename);
    const withExt = base.endsWith('.md') ? base : `${base}.md`;
    return withExt;
  }

  private extractTitle(filename: string, content: string): string {
    const headingMatch = content.match(/^#\s+(.+)$/m);
    if (headingMatch?.[1]) {
      return headingMatch[1].trim();
    }
    return filename
      .replace(/\.md$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  private extractPreview(content: string): string {
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));
    const joined = lines.join(' ').replace(/[*_`>#-]/g, '').trim();
    if (!joined) return 'Empty note';
    return joined.length > 120 ? `${joined.slice(0, 117)}...` : joined;
  }

  public async listNotes(): Promise<NoteSummary[]> {
    await this.ensureDir();
    const entries = await readdir(this.notesDir, { withFileTypes: true });
    const mdFiles = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md'));

    const items = await Promise.all(
      mdFiles.map(async (entry) => {
        const fullPath = join(this.notesDir, entry.name);
        const [content, fileStat] = await Promise.all([
          readFile(fullPath, 'utf-8'),
          stat(fullPath),
        ]);
        return {
          filename: entry.name,
          title: this.extractTitle(entry.name, content),
          updatedAt: fileStat.mtime.toISOString(),
          preview: this.extractPreview(content),
          sizeBytes: fileStat.size,
          _mtime: fileStat.mtimeMs,
        };
      }),
    );

    items.sort((a, b) => b._mtime - a._mtime);
    return items.map(({ _mtime: _, ...summary }) => summary);
  }

  public async readNote(filenameOrQuery: string): Promise<NoteDetail | null> {
    await this.ensureDir();
    const safeDirect = this.resolveSafeFilename(filenameOrQuery);
    const directPath = join(this.notesDir, safeDirect);

    try {
      const [content, fileStat] = await Promise.all([
        readFile(directPath, 'utf-8'),
        stat(directPath),
      ]);
      return {
        filename: safeDirect,
        title: this.extractTitle(safeDirect, content),
        updatedAt: fileStat.mtime.toISOString(),
        preview: this.extractPreview(content),
        sizeBytes: fileStat.size,
        content,
      };
    } catch {
      // Fallback: fuzzy match by title or slug
      const notes = await this.listNotes();
      const needle = filenameOrQuery.toLowerCase().trim();
      const matched = notes.find(
        (n) =>
          n.filename.toLowerCase() === needle ||
          n.title.toLowerCase() === needle ||
          n.title.toLowerCase().includes(needle) ||
          n.filename.toLowerCase().includes(needle),
      );
      if (!matched) return null;
      const fullPath = join(this.notesDir, matched.filename);
      const content = await readFile(fullPath, 'utf-8');
      return {
        ...matched,
        content,
      };
    }
  }

  public async saveNote(title: string, content: string): Promise<NoteDetail> {
    await this.ensureDir();
    const cleanTitle = title.trim() || 'Untitled Note';
    const filename = `${this.slugify(cleanTitle)}.md`;
    const fullPath = join(this.notesDir, filename);

    const trimmedContent = content.trim();
    const normalizedMarkdown = trimmedContent.startsWith('# ')
      ? `${trimmedContent}\n`
      : `# ${cleanTitle}\n\n${trimmedContent}\n`;

    await writeFile(fullPath, normalizedMarkdown, 'utf-8');
    const fileStat = await stat(fullPath);

    return {
      filename,
      title: cleanTitle,
      updatedAt: fileStat.mtime.toISOString(),
      preview: this.extractPreview(normalizedMarkdown),
      sizeBytes: fileStat.size,
      content: normalizedMarkdown,
    };
  }

  public async deleteNote(filename: string): Promise<boolean> {
    await this.ensureDir();
    const safe = this.resolveSafeFilename(filename);
    const fullPath = join(this.notesDir, safe);
    try {
      await unlink(fullPath);
      return true;
    } catch {
      return false;
    }
  }
}

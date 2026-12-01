import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { StudioImage, StudioStatePayload } from '../shared/ipc';

interface StudioManifestEntry {
  id: number;
  filename: string;
  mimeType: string;
  prompt: string;
  source: 'gemini' | 'pollinations';
  basedOnId?: number;
  usedReference?: boolean;
  createdAt: string;
}

interface StudioManifest {
  nextId: number;
  items: StudioManifestEntry[];
}

function extFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  return 'png';
}

export class ImageStore {
  private readonly assetsDir: string;
  private readonly generatedDir: string;
  private readonly referencePath: string;
  private readonly manifestPath: string;

  constructor(projectRoot: string) {
    this.assetsDir = resolve(projectRoot, 'assets');
    this.generatedDir = resolve(this.assetsDir, 'generated');
    this.referencePath = join(this.assetsDir, 'reference.png');
    this.manifestPath = join(this.generatedDir, 'manifest.json');
  }

  private async ensureDirs(): Promise<void> {
    await mkdir(this.generatedDir, { recursive: true });
  }

  private async readManifest(): Promise<StudioManifest> {
    await this.ensureDirs();
    try {
      const raw = await readFile(this.manifestPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StudioManifest>;
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      const maxExisting = items.reduce((m, it) => Math.max(m, Number(it.id) || 0), 0);
      const nextId = Math.max(Number(parsed.nextId) || 1, maxExisting + 1);
      return { nextId, items };
    } catch {
      return { nextId: 1, items: [] };
    }
  }

  private async writeManifest(manifest: StudioManifest): Promise<void> {
    await this.ensureDirs();
    await writeFile(this.manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
  }

  public async getReferencePhoto(): Promise<{
    buffer: Buffer;
    mimeType: string;
    dataUrl: string;
  } | null> {
    try {
      await stat(this.referencePath);
      const buffer = await readFile(this.referencePath);
      const mimeType = 'image/png';
      return {
        buffer,
        mimeType,
        dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      };
    } catch {
      return null;
    }
  }

  public async saveReferencePhoto(pngBuffer: Buffer): Promise<string> {
    await this.ensureDirs();
    await writeFile(this.referencePath, pngBuffer);
    return `data:image/png;base64,${pngBuffer.toString('base64')}`;
  }

  public async removeReferencePhoto(): Promise<boolean> {
    try {
      await unlink(this.referencePath);
      return true;
    } catch {
      return false;
    }
  }

  public async saveGeneratedImage(params: {
    buffer: Buffer;
    mimeType: string;
    prompt: string;
    source: 'gemini' | 'pollinations';
    basedOnId?: number;
    usedReference?: boolean;
  }): Promise<StudioImage> {
    const manifest = await this.readManifest();
    const id = manifest.nextId;
    manifest.nextId = id + 1;

    const ext = extFromMime(params.mimeType);
    const filename = `image-${id}.${ext}`;
    const fullPath = join(this.generatedDir, filename);
    await writeFile(fullPath, params.buffer);

    const entry: StudioManifestEntry = {
      id,
      filename,
      mimeType: params.mimeType || 'image/png',
      prompt: params.prompt,
      source: params.source,
      basedOnId: params.basedOnId,
      usedReference: params.usedReference,
      createdAt: new Date().toISOString(),
    };

    // Always insert newest generated or edited image at Position #1 (top-left)
    manifest.items.unshift(entry);
    await this.writeManifest(manifest);

    return {
      id: entry.id,
      filename: entry.filename,
      prompt: entry.prompt,
      source: entry.source,
      basedOnId: entry.basedOnId,
      usedReference: entry.usedReference,
      createdAt: entry.createdAt,
      dataUrl: `data:${entry.mimeType};base64,${params.buffer.toString('base64')}`,
    };
  }

  public async getImageById(imageId: number): Promise<{
    entry: StudioManifestEntry;
    buffer: Buffer;
    dataUrl: string;
  } | null> {
    const manifest = await this.readManifest();
    // Look up by persistent ID first; fallback to 1-based grid position if ID not found
    let entry = manifest.items.find((it) => it.id === imageId);
    if (!entry && imageId >= 1 && imageId <= manifest.items.length) {
      entry = manifest.items[imageId - 1];
    }
    if (!entry) return null;

    try {
      const fullPath = join(this.generatedDir, entry.filename);
      const buffer = await readFile(fullPath);
      return {
        entry,
        buffer,
        dataUrl: `data:${entry.mimeType};base64,${buffer.toString('base64')}`,
      };
    } catch {
      return null;
    }
  }

  public async listImages(): Promise<StudioImage[]> {
    const manifest = await this.readManifest();
    const validEntries: StudioManifestEntry[] = [];
    const results: StudioImage[] = [];
    let dirty = false;

    for (const entry of manifest.items) {
      try {
        const fullPath = join(this.generatedDir, entry.filename);
        const buffer = await readFile(fullPath);
        validEntries.push(entry);
        results.push({
          id: entry.id,
          filename: entry.filename,
          prompt: entry.prompt,
          source: entry.source,
          basedOnId: entry.basedOnId,
          usedReference: entry.usedReference,
          createdAt: entry.createdAt,
          dataUrl: `data:${entry.mimeType};base64,${buffer.toString('base64')}`,
        });
      } catch {
        dirty = true;
      }
    }

    if (dirty) {
      manifest.items = validEntries;
      await this.writeManifest(manifest);
    }

    return results;
  }

  public async getStudioPayload(): Promise<StudioStatePayload> {
    const [images, ref] = await Promise.all([this.listImages(), this.getReferencePhoto()]);
    return {
      images,
      hasReferencePhoto: Boolean(ref),
      referenceDataUrl: ref?.dataUrl ?? null,
    };
  }

  public async deleteImage(imageId: number): Promise<boolean> {
    const manifest = await this.readManifest();
    const idx = manifest.items.findIndex((it) => it.id === imageId);
    if (idx === -1) return false;

    const [removed] = manifest.items.splice(idx, 1);
    await this.writeManifest(manifest);
    try {
      await unlink(join(this.generatedDir, removed.filename));
    } catch {
      // Ignore already missing file
    }
    return true;
  }
}

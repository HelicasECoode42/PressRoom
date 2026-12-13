import JSZip from 'jszip';
import { z } from 'zod';
import type { BookProject, ContentBlock, FontDescriptor, TemplateRecord } from '../core/schema/types';
import {
  SCHEMA_VERSION,
  sanitizeBlocks,
  sanitizeFilename,
  sanitizeFontDescriptor,
  sanitizeSvgMarkup,
  safeId,
  sanitizeProject,
  sanitizeTemplate,
} from '../core/schema/sanitize';
import { db, type AssetRow, type ChapterBlocksRow } from './db';
import { triggerBlobDownload } from './exporters';

/**
 * 工程级备份：书稿 + 全部章节块 + 模板 + 装饰图 / 本地字体，打成一个 ZIP。
 * 这是"换电脑""换浏览器""误清缓存"之后唯一能把工作原样搬回来的东西，
 * 所以它包含的是工程数据，而不是导出用的 PDF。
 */

interface BackupManifest {
  format: 'pressroom-backup';
  version: number;
  exportedAt: number;
  books: BookProject[];
  blocks: Record<string, Record<string, ContentBlock[]>>;
  templates: TemplateRecord[];
  fonts: FontDescriptor[];
  assets: Array<{ id: string; name: string; mimeType: string; kind: AssetRow['kind']; file: string; meta?: string }>;
}

const BACKUP_FILE = 'pressroom-backup.json';
const MAX_BACKUP_BYTES = 300 * 1024 * 1024;
const manifestSchema = z.object({
  format: z.literal('pressroom-backup'),
  version: z.number().int().min(1).max(SCHEMA_VERSION),
  books: z.array(z.unknown()).min(1),
  blocks: z.record(z.string(), z.record(z.string(), z.array(z.unknown()))),
  templates: z.array(z.unknown()).default([]),
  fonts: z.array(z.unknown()).default([]),
  assets: z.array(z.object({
    id: z.string(),
    name: z.string().max(512),
    mimeType: z.string(),
    kind: z.enum(['image', 'font', 'cover']),
    file: z.string(),
    meta: z.string().max(4096).optional(),
  })).default([]),
});

async function readEntry(entry: JSZip.JSZipObject, limit: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const chunks: BlobPart[] = [];
    let size = 0;
    const streamedEntry = entry as JSZip.JSZipObject & {
      internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
    };
    const stream = streamedEntry.internalStream('uint8array');
    stream.on('data', (chunk) => {
      size += chunk.byteLength;
      if (size > limit) {
        stream.pause();
        reject(new Error('备份解压后的数据超过允许大小'));
      } else {
        chunks.push(chunk as BlobPart);
      }
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(new Blob(chunks)));
    stream.resume();
  });
}

function assetExtension(mimeType: string, name: string): string {
  const byMime: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/gif': 'gif',
    'font/ttf': 'ttf',
    'font/otf': 'otf',
  };
  if (byMime[mimeType]) return byMime[mimeType];
  const match = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return match ? match[1].toLowerCase() : 'bin';
}

export async function exportProjectBackup(
  books: BookProject[],
  activeBookId: string,
  activeBlocks: Record<string, ContentBlock[]>,
  templates: TemplateRecord[],
  fonts: FontDescriptor[],
  pendingRows: ChapterBlocksRow[] = [],
): Promise<void> {
  const zip = new JSZip();
  const blocks: BackupManifest['blocks'] = {};
  const booksToBackup = books.map((book) => structuredClone(book));

  for (const book of booksToBackup) {
    const rows = await db.chapterBlocks.where('projectId').equals(book.id).toArray();
    const savedBlocks = new Map(rows.map((row) => [row.chapterId, row.blocks]));
    for (const row of pendingRows) {
      if (row.projectId === book.id) savedBlocks.set(row.chapterId, row.blocks);
    }
    const map: Record<string, ContentBlock[]> = {};
    for (const chapterId of book.chapterOrder) {
      const current = book.id === activeBookId ? activeBlocks[chapterId] : undefined;
      const chapterBlocks = current ?? savedBlocks.get(chapterId);
      if (!chapterBlocks) throw new Error(`无法读取章节正文：${book.chapters[chapterId].title}`);
      map[chapterId] = chapterBlocks;
    }
    blocks[book.id] = map;
  }

  const manifest: BackupManifest = {
    format: 'pressroom-backup',
    version: SCHEMA_VERSION,
    exportedAt: Date.now(),
    books: booksToBackup,
    blocks,
    templates,
    fonts,
    assets: [],
  };

  const assets = await db.assets.toArray();
  for (const asset of assets) {
    const ext = assetExtension(asset.mimeType, asset.name);
    const file = `assets/${asset.id}.${ext}`;
    zip.file(file, asset.blob);
    manifest.assets.push({
      id: asset.id,
      name: asset.name,
      mimeType: asset.mimeType,
      kind: asset.kind,
      file,
      meta: asset.meta,
    });
  }

  zip.file(BACKUP_FILE, JSON.stringify(manifest));
  const blob = await zip.generateAsync({ type: 'blob' });
  const stamp = new Date().toISOString().slice(0, 10);
  triggerBlobDownload(blob, `pressroom-backup-${stamp}.zip`);
}

export interface RestoreResult {
  books: BookProject[];
  trashedBooks: BookProject[];
  templates: TemplateRecord[];
  fonts: FontDescriptor[];
  assetCount: number;
}

/** 读取备份包并覆盖式写回本地库；返回恢复后的列表供 store 使用 */
export async function importProjectBackup(file: File): Promise<RestoreResult> {
  if (file.size > MAX_BACKUP_BYTES) {
    throw new Error('备份包过大（超过 300MB），请确认文件是否正确');
  }
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const manifestFile = zip.file(BACKUP_FILE);
  if (!manifestFile) throw new Error('不是 PressRoom 备份包（缺少 pressroom-backup.json）');

  const manifestBlob = await readEntry(manifestFile, MAX_BACKUP_BYTES);
  const manifestResult = manifestSchema.safeParse(JSON.parse(await manifestBlob.text()));
  if (!manifestResult.success) throw new Error('备份清单格式或版本不受支持');
  const manifest = manifestResult.data;
  const books: BookProject[] = [];
  const trashedBooks: BookProject[] = [];
  const blocksByBook = new Map<string, Record<string, ContentBlock[]>>();

  for (const raw of manifest.books) {
    const project = sanitizeProject(raw);
    if (!project || blocksByBook.has(project.id)) throw new Error('备份有无效或重复的书稿');
    (project.trashedAt ? trashedBooks : books).push(project);
    const chapterBlocks = manifest.blocks[project.id] ?? {};
    const map: Record<string, ContentBlock[]> = {};
    for (const chapterId of project.chapterOrder) {
      const list = chapterBlocks[chapterId];
      if (!Array.isArray(list)) throw new Error(`备份缺少正文：${project.meta.title} · ${project.chapters[chapterId].title}`);
      const sanitized = sanitizeBlocks(list);
      if (sanitized.length !== list.length) throw new Error('备份含有无法读取的正文块');
      map[chapterId] = sanitized;
    }
    blocksByBook.set(project.id, map);
  }
  if (books.length === 0) throw new Error('备份包里没有可恢复的书稿');

  const templates: TemplateRecord[] = [];
  for (const raw of manifest.templates ?? []) {
    const tpl = sanitizeTemplate(raw);
    if (tpl) templates.push(tpl);
  }

  const fonts: FontDescriptor[] = [];
  for (const raw of manifest.fonts ?? []) {
    const font = sanitizeFontDescriptor(raw);
    if (font) fonts.push(font);
  }

  const assetRows = new Map<string, AssetRow>();
  let remaining = MAX_BACKUP_BYTES - manifestBlob.size;
  for (const entry of manifest.assets) {
    const id = safeId(entry.id, '');
    const extension = assetExtension(entry.mimeType, entry.name);
    const allowedMime = entry.kind === 'font'
      ? /^(?:font\/(?:ttf|otf|woff2?)|application\/octet-stream)$/
      : /^image\/(?:png|jpeg|webp|gif|svg\+xml)$/;
    const zipEntry = zip.file(entry.file);
    if (!id || assetRows.has(id) || !allowedMime.test(entry.mimeType) ||
      entry.file !== `assets/${id}.${extension}` || !zipEntry) {
      throw new Error('备份包含无效、重复或缺失的素材');
    }
    const content = await readEntry(zipEntry, remaining);
    remaining -= content.size;
    const safeBlob =
      entry.mimeType === 'image/svg+xml'
        ? new Blob([sanitizeSvgMarkup(await content.text())], { type: 'image/svg+xml' })
        : new Blob([content], { type: entry.mimeType });
    assetRows.set(id, {
      id, name: entry.name, mimeType: entry.mimeType, kind: entry.kind,
      blob: safeBlob, meta: entry.meta, createdAt: Date.now(),
    });
  }

  await db.transaction('rw', db.projects, db.chapterBlocks, db.templates, db.assets, async () => {
    await db.projects.clear();
    await db.chapterBlocks.clear();
    await db.templates.clear();
    await db.assets.clear();
    await db.projects.bulkPut([...books, ...trashedBooks].map((book) => ({
      ...book, storageRevision: crypto.randomUUID(),
    })));
    for (const [bookId, map] of blocksByBook) {
      const rows = Object.entries(map).map(([chapterId, chapterBlocks]) => ({
        key: `${bookId}::${chapterId}`, projectId: bookId, chapterId, blocks: chapterBlocks, updatedAt: Date.now(),
      }));
      if (rows.length > 0) await db.chapterBlocks.bulkPut(rows);
    }
    if (templates.length > 0) await db.templates.bulkPut(templates);
    if (assetRows.size > 0) await db.assets.bulkPut([...assetRows.values()]);
  });
  return { books, trashedBooks, templates, fonts, assetCount: assetRows.size };
}

export function backupFilename(prefix = 'pressroom-backup'): string {
  return sanitizeFilename(`${prefix}-${new Date().toISOString().slice(0, 10)}`);
}

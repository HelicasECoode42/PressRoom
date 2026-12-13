import { splitMarkdownToChapters } from '../core/text/textCleaner';
import { parseHtmlToChapters } from '../core/text/ao3Parser';
import { countBodyWords } from '../core/text/wordCount';
import type { ContentBlock } from '../core/schema/types';

export interface ImportedChapterPayload {
  title: string;
  blocks: ContentBlock[];
  wordCount: number;
  author?: string;
}

/** 单稿上限 60MB：再大基本是选错文件，或需要先在编辑器里处理 */
export const MAX_MANUSCRIPT_BYTES = 60 * 1024 * 1024;
const ALLOWED_EXTENSIONS = /\.(md|markdown|txt|docx|html|htm|epub)$/i;

export interface ParseOptions {
  /** 把单个换行当作折行（Word / 记事本导出的 TXT 常见） */
  joinHardWraps?: boolean;
}

/** 自动探测 UTF-8 / GB18030 解码文本文件，避免 Windows 老旧 txt 乱码 */
async function decodeTextFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('gb18030').decode(buf);
  }
}

function assertImportable(file: File): void {
  if (!ALLOWED_EXTENSIONS.test(file.name)) {
    throw new Error(`「${file.name}」不是支持的稿件格式，请使用 .md、.txt、.docx、.html 或 .epub`);
  }
  if (file.size === 0) {
    throw new Error(`「${file.name}」是空文件`);
  }
  if (file.size > MAX_MANUSCRIPT_BYTES) {
    throw new Error(`「${file.name}」超过 60MB，请拆分后分批导入`);
  }
}

/** 解析标准 EPUB（含 AO3 官方 Download → EPUB） */
async function parseEpubFile(file: File, baseTitle: string): Promise<ImportedChapterPayload[]> {
  const { default: JSZip } = await import('jszip');
  let zip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new Error(`「${file.name}」无法解析，可能不是有效的 .epub 文件`);
  }

  // 1. 定位 OPF 路径
  let opfPath = '';
  const containerXml = await zip.file('META-INF/container.xml')?.async('string');
  if (containerXml) {
    const m = containerXml.match(/full-path=["']([^"']+)["']/i);
    if (m) opfPath = m[1];
  }
  if (!opfPath) {
    const found = Object.keys(zip.files).find((name) => name.toLowerCase().endsWith('.opf'));
    if (found) opfPath = found;
  }

  const spinePaths: string[] = [];
  if (opfPath) {
    const opfContent = await zip.file(opfPath)?.async('string');
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    if (opfContent) {
      const manifest = new Map<string, string>();
      for (const m of opfContent.matchAll(/<\s*item\b([^>]+)>/gi)) {
        const attrs = m[1];
        const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1];
        const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
        const mediaType = attrs.match(/\bmedia-type=["']([^"']+)["']/i)?.[1] ?? '';
        if (id && href && (/xhtml|html/i.test(mediaType) || /\.(xhtml|html|htm)$/i.test(href))) {
          manifest.set(id, decodeURIComponent(opfDir + href));
        }
      }
      for (const m of opfContent.matchAll(/<\s*itemref\b([^>]+)>/gi)) {
        const idref = m[1].match(/\bidref=["']([^"']+)["']/i)?.[1];
        const resolved = idref ? manifest.get(idref) : undefined;
        if (resolved) spinePaths.push(resolved);
      }
    }
  }

  // 回退：若 OPF 未列出 spine，按文件名排序读取所有 html/xhtml
  const docPaths =
    spinePaths.length > 0
      ? spinePaths
      : Object.keys(zip.files)
          .filter((name) => /\.(xhtml|html|htm)$/i.test(name) && !/(toc|nav|cover)\./i.test(name))
          .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

  const out: ImportedChapterPayload[] = [];
  let idx = 0;
  for (const docPath of docPaths) {
    const entry = zip.file(docPath);
    if (!entry) continue;
    const html = await entry.async('string');
    const parsed = parseHtmlToChapters(html, `${baseTitle} ${++idx}`);
    for (const ch of parsed.chapters) {
      if (ch.blocks.length === 0) continue;
      out.push({
        title: ch.title,
        blocks: ch.blocks,
        wordCount: countBodyWords(ch.blocks),
        author: ch.author,
      });
    }
  }
  if (out.length === 0) {
    throw new Error(`「${file.name}」中未识别到可导入的正文章节`);
  }
  return out;
}

/** 支持批量导入 .md / .txt / .docx 文稿并自动解析为语义块树 */
export async function parseManuscriptFiles(
  files: FileList | File[],
  options: ParseOptions = {},
): Promise<ImportedChapterPayload[]> {
  const sorted = Array.from(files).sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
  );
  const results: ImportedChapterPayload[] = [];

  for (const file of sorted) {
    assertImportable(file);
    const baseTitle = file.name.replace(ALLOWED_EXTENSIONS, '');
    const lower = file.name.toLowerCase();

    if (lower.endsWith('.docx')) {
      const arrayBuffer = await file.arrayBuffer();
      let rawText: string;
      try {
        const { default: mammoth } = await import('mammoth');
        const extracted = await mammoth.extractRawText({ arrayBuffer });
        rawText = extracted.value;
      } catch {
        throw new Error(`「${file.name}」无法解析，可能不是有效的 .docx（旧版 .doc 需要另存为 .docx）`);
      }
      const split = splitMarkdownToChapters(rawText, baseTitle, {
        joinHardWraps: options.joinHardWraps,
      });
      for (const ch of split) {
        results.push({ title: ch.title, blocks: ch.blocks, wordCount: countBodyWords(ch.blocks) });
      }
    } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      const html = await decodeTextFile(file);
      const parsed = parseHtmlToChapters(html, baseTitle);
      if (parsed.chapters.length === 0) {
        throw new Error(`「${file.name}」中未识别到正文段落`);
      }
      for (const ch of parsed.chapters) {
        results.push({
          title: ch.title,
          blocks: ch.blocks,
          wordCount: countBodyWords(ch.blocks),
          author: ch.author,
        });
      }
    } else if (lower.endsWith('.epub')) {
      const epubChapters = await parseEpubFile(file, baseTitle);
      results.push(...epubChapters);
    } else {
      const text = await decodeTextFile(file);
      const split = splitMarkdownToChapters(text, baseTitle, { joinHardWraps: options.joinHardWraps });
      for (const ch of split) {
        results.push({ title: ch.title, blocks: ch.blocks, wordCount: countBodyWords(ch.blocks) });
      }
    }
  }

  return results;
}

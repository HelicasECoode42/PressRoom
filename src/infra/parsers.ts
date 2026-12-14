import { splitMarkdownToChapters } from '../core/text/textCleaner';
import { parseHtmlToChapters } from '../core/text/ao3Parser';
import { countBodyWords } from '../core/text/wordCount';
import type { ContentBlock } from '../core/schema/types';

export interface ImportedChapterPayload {
  title: string;
  blocks: ContentBlock[];
  wordCount: number;
  author?: string;
  workTitle?: string;
  workAuthor?: string;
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

function manuscript(html: string, fallbackTitle: string, title?: string, author?: string) {
  const doc = parseHtmlToChapters(html, fallbackTitle);
  const workTitle = (/id=["']preface["']/i.test(html) && doc.workTitle) || title;
  const workAuthor = doc.workAuthor || author;
  return doc.chapters.map(ch => ({
    ...ch, wordCount: countBodyWords(ch.blocks), author: ch.author || workAuthor, workTitle, workAuthor,
  }));
}

function xml(source: string) {
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('EPUB 书目 XML 格式错误');
  return (name: string) => Array.from(doc.getElementsByTagNameNS('*', name));
}

/** OPF 的 href 相对于包文件所在目录，书脊顺序决定阅读顺序。 */
async function parseEpubFile(file: File, baseTitle: string): Promise<ImportedChapterPayload[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const container = await zip.file('META-INF/container.xml')?.async('string');
  const opfPath = (container && xml(container)('rootfile')[0]?.getAttribute('full-path'))
    || Object.keys(zip.files).find(name => /\.opf$/i.test(name));
  const paths: string[] = [];
  let title: string | undefined;
  let author: string | undefined;
  if (opfPath) {
    const source = await zip.file(opfPath)?.async('string');
    if (!source) throw new Error('EPUB 缺少书目文件 ' + opfPath);
    const elements = xml(source);
    title = elements('title')[0]?.textContent?.trim();
    author = elements('creator').map(el => el.textContent?.trim()).filter(Boolean).join(', ');
    const manifest = new Map(elements('item').map(item => [item.getAttribute('id'), item]));
    const base = new URL(opfPath, 'https://epub.local/');
    for (const ref of elements('itemref')) {
      const id = ref.getAttribute('idref');
      const item = manifest.get(id);
      const href = item?.getAttribute('href');
      if (!item || !href) throw new Error('EPUB 书脊缺少对应文件 ' + id);
      if (item.getAttribute('properties')?.split(/\s+/).includes('nav')) continue;
      if (!/html/i.test(item.getAttribute('media-type') || href)) continue;
      paths.push(decodeURIComponent(new URL(href, base).pathname.slice(1)));
    }
  }
  if (!paths.length) {
    paths.push(...Object.keys(zip.files)
      .filter(name => /\.(xhtml|html|htm)$/i.test(name) && !/(toc|nav|cover)\./i.test(name))
      .sort((a,b) => a.localeCompare(b, 'en', { numeric: true })));
  }
  const parts: string[] = [];
  for (const path of paths) {
    const entry = zip.file(path);
    if (!entry) throw new Error('「' + file.name + '」缺少章节文件 ' + path);
    const html = await entry.async('string');
    parts.push(html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html);
  }
  // Calibre 可将作品前言、章首、续页和后记分散到不同的 XHTML。
  const joined = parts.join('\n');
  const ao3 = /id=["']preface["']/i.test(joined) && /id=["']chapters["']/i.test(joined);
  const out = ao3 ? manuscript(joined, baseTitle, title, author)
    : parts.flatMap((part, i) => manuscript(part, baseTitle + ' ' + (i + 1), title, author));
  if (!out.length) throw new Error('「' + file.name + '」中未识别到正文');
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
      const chapters = manuscript(html, baseTitle);
      if (!chapters.length) throw new Error('「' + file.name + '」中未识别到正文段落');
      results.push(...chapters);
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

  if (sorted.length > 1) for (const item of results) {
    delete item.workTitle;
    delete item.workAuthor;
  }
  return results;
}

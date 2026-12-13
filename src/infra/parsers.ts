import { splitMarkdownToChapters } from '../core/text/textCleaner';
import { countBodyWords } from '../core/text/wordCount';
import type { ContentBlock } from '../core/schema/types';

export interface ImportedChapterPayload {
  title: string;
  blocks: ContentBlock[];
  wordCount: number;
}

/** 单稿上限 60MB：再大基本是选错文件，或需要先在编辑器里处理 */
export const MAX_MANUSCRIPT_BYTES = 60 * 1024 * 1024;
const ALLOWED_EXTENSIONS = /\.(md|markdown|txt|docx)$/i;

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
    throw new Error(`「${file.name}」不是支持的稿件格式，请使用 .md、.txt 或 .docx`);
  }
  if (file.size === 0) {
    throw new Error(`「${file.name}」是空文件`);
  }
  if (file.size > MAX_MANUSCRIPT_BYTES) {
    throw new Error(`「${file.name}」超过 60MB，请拆分后分批导入`);
  }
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

import mammoth from 'mammoth';
import { splitMarkdownToChapters } from '../core/text/textCleaner';
import type { ContentBlock } from '../core/schema/types';

export interface ImportedChapterPayload {
  title: string;
  blocks: ContentBlock[];
  wordCount: number;
}

function countChars(blocks: ContentBlock[]): number {
  return blocks.reduce((acc, b) => acc + b.raw.replace(/\s+/g, '').length, 0);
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

/** 支持批量导入 .md / .txt / .docx 文稿并自动解析为语义块树 */
export async function parseManuscriptFiles(files: FileList | File[]): Promise<ImportedChapterPayload[]> {
  const sorted = Array.from(files).sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
  );
  const results: ImportedChapterPayload[] = [];

  for (const file of sorted) {
    const baseTitle = file.name.replace(/\.(md|markdown|txt|docx)$/i, '');
    const lower = file.name.toLowerCase();

    if (lower.endsWith('.docx')) {
      const arrayBuffer = await file.arrayBuffer();
      const { value: rawText } = await mammoth.extractRawText({ arrayBuffer });
      const split = splitMarkdownToChapters(rawText, baseTitle);
      for (const ch of split) {
        results.push({ title: ch.title, blocks: ch.blocks, wordCount: countChars(ch.blocks) });
      }
    } else {
      const text = await decodeTextFile(file);
      const split = splitMarkdownToChapters(text, baseTitle);
      for (const ch of split) {
        results.push({ title: ch.title, blocks: ch.blocks, wordCount: countChars(ch.blocks) });
      }
    }
  }

  return results;
}

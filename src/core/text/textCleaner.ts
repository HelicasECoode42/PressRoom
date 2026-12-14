import type { ContentBlock } from '../schema/types';
import { startsWithClosingPunctuation } from './lineBreak';
import { inspectPairs } from './punctuationPairs';

export interface CleanIssue {
  id: string;
  blockId: string;
  severity: 'error' | 'warning';
  ruleCode: string;
  message: string;
  before: string;
  after: string;
  batchSafe?: boolean;
  offset?: number;
}

const trimParagraphEdges = (text: string) => text.replace(/^[ \u3000\t]+|[ \u3000\t]+$/g, '');
const chineseAsciiEllipsis = /(?<=[\p{Script=Han}“”‘’。，！？：；、])\.{3}(?![.a-z\d/])/giu;
const unusualEllipsis = /(?<!…)…(?:…{2})?(?!…)|…{5,}|\.{3,}/u;
const redundantEnumeration = /……\s*(等等|什么的|等)(?=\s*(?:$|[，。；！？、”’）]))/gu;
const normalizeChineseEllipsis = (text: string) => text.replace(chineseAsciiEllipsis, '……');

export function fixPunctuationFormatting(block: ContentBlock): ContentBlock {
  if (block.type !== 'paragraph') return block;
  const raw = normalizeChineseEllipsis(trimParagraphEdges(block.raw));
  return raw === block.raw ? block : { ...block, raw };
}

/**
 * 按原稿正文段落检查部分标点和空白规则。浏览器断行由排版层处理。
 */
export function inspectBlocksGB15834(blocks: ContentBlock[]): CleanIssue[] {
  const issues: CleanIssue[] = [];
  let seq = 0;

  for (const [index, blk] of blocks.entries()) {
    if (blk.type !== 'paragraph') continue;
    const text = blk.raw;
    const next = blocks[index + 1];
    const continuesQuote = next?.type === 'paragraph' && next.raw.trimStart().startsWith('“');
    let lineStart = 0;
    for (const line of text.split(/(?<=\n)/u)) {
      const offset = lineStart + line.length - line.trimStart().length;
      lineStart += line.length;
      if (!startsWithClosingPunctuation(line)) continue;
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'PUNCT-START',
        message: '原稿行首出现禁用标点，请核对是否误换行或多打了标点。',
        before: text,
        after: text,
        offset,
      });
    }

    for (const match of text.matchAll(/([，。、；：])\1+/gu)) {
      const offset = match.index;
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'PUNCT-REPEAT',
        message: `连续输入了多个「${match[1]}」，请核对是否重复。`,
        before: text,
        after: text.slice(0, offset) + match[1] + text.slice(offset + match[0].length),
        offset,
      });
    }

    // 1. 段首尾多余手敲空格
    const trimmed = trimParagraphEdges(text);
    if (trimmed !== text) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'WS-EDGE',
        message: '存在段首或段尾手敲空格，建议交由排版引擎统一 2em 缩进',
        before: text,
        after: trimmed,
        batchSafe: true,
        offset: /^[ \u3000\t]/.test(text) ? 0 : Math.max(0, trimmed.length - 1),
      });
    }

    // 2. 省略号规范（GB 4.11 / A.9.1 / A.9.2）
    const ellipsis = normalizeChineseEllipsis(text);
    const ellipsisOffset = text.search(ellipsis !== text ? chineseAsciiEllipsis : unusualEllipsis);
    if (ellipsisOffset >= 0) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'error',
        ruleCode: 'GB-A91',
        message: ellipsis !== text ? '中文正文中的三个英文点可统一为六点省略号。' : '请核对省略号形式及语境。诗行或段落的省略可以用两个省略号。',
        before: text,
        after: ellipsis,
        batchSafe: ellipsis !== text,
        offset: ellipsisOffset,
      });
    }
    const doubleEllipsisOffset = text.search(/(?<!…)…{4}(?!…)/);
    if (doubleEllipsisOffset >= 0 && text.trim() !== '…………') {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'GB-515',
        message: '两个省略号连用时应单独占一行，请核对是否在省略诗行或段落。',
        before: text,
        after: text,
        offset: doubleEllipsisOffset,
      });
    }
    const enumerationOffset = text.search(redundantEnumeration);
    if (enumerationOffset >= 0) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'GB-A92',
        message: 'GB/T 15834 A.9.2：省略号与“等/等等”不宜同时连用',
        before: text,
        after: text.replace(redundantEnumeration, '$1'),
        offset: enumerationOffset,
      });
    }

    for (const match of text.matchAll(/[！？!?]+/gu)) {
      const run = match[0];
      const normalized = run.replace(/!/g, '！').replace(/\?/g, '？');
      const mixed = normalized.includes('？') && normalized.includes('！');
      if (mixed ? normalized === '？！' : run.length <= 3) continue;
      const replacement = mixed ? (run === '!?' ? '?!' : '？！') : run.slice(0, 3);
      issues.push({
        id: `iss-${++seq}`, blockId: blk.id, severity: 'warning',
        ruleCode: mixed ? 'GB-4334' : normalized.startsWith('？') ? 'GB-4233' : 'GB-4333',
        message: mixed ? '问叹连用时，问号在前、叹号在后，各用一个。' : '语气强烈时同一问号或叹号至多连用三个。',
        before: text, after: text.slice(0, match.index) + replacement + text.slice(match.index + run.length),
        offset: match.index,
      });
    }
    for (const finding of inspectPairs(text, continuesQuote)) {
      issues.push({ id: `iss-${++seq}`, blockId: blk.id, severity: 'warning', before: text, after: text, ...finding });
    }
  }

  return issues;
}

/** 拆分选项：joinHardWraps 把单个换行当作折行而非分段（Word / 记事本导出的 TXT 常见） */
export interface SplitOptions {
  joinHardWraps?: boolean;
}

const TERMINAL_PUNCT = /[。！？…」』”’）】》]$/;
const LATIN_TAIL = /[A-Za-z0-9,.;:!?]$/;
const LATIN_HEAD = /^[A-Za-z0-9]/;

/** 将纯文本/Markdown 智能拆分为章节与块树 */
export function splitMarkdownToChapters(
  rawText: string,
  fallbackTitle: string,
  options: SplitOptions = {},
): Array<{ title: string; blocks: ContentBlock[] }> {
  const joinHardWraps = options.joinHardWraps === true;
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const definitions = new Map<string, string>();
  const chapterNotes = new Map<ContentBlock[], Map<string, string>>();
  let localNotes = new Map<string, string>();
  const references = new Set([...rawText.matchAll(/\[\^(\d+)\](?!:)/g)].map(m => m[1]));
  const chapters: Array<{ title: string; blocks: ContentBlock[] }> = [];
  let curTitle = fallbackTitle;
  let curBlocks: ContentBlock[] = [];
  let seq = 0;
  let paragraphBuffer: string[] = [];
  let quoteBuffer: string[] = [];

  const flushParagraph = () => {
    if (paragraphBuffer.length === 0) return;
    curBlocks.push({ id: `blk-${++seq}`, type: 'paragraph', raw: paragraphBuffer.join('') });
    paragraphBuffer = [];
  };

  const flushQuote = () => {
    if (quoteBuffer.length === 0) return;
    curBlocks.push({ id: `blk-${++seq}`, type: 'letter', raw: quoteBuffer.join('\n') });
    quoteBuffer = [];
  };

  const flushAll = () => {
    flushParagraph();
    flushQuote();
  };

  const pushChapterIfNonEmpty = () => {
    flushAll();
    if (curBlocks.length > 0) {
      chapters.push({ title: curTitle, blocks: curBlocks });
      chapterNotes.set(curBlocks, localNotes);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      // 空行是段落与引用边界，两种模式下都断开
      flushAll();
      continue;
    }

    const definition = line.match(/^\[\^(\d+)\]:\s*(.+)$/);
    if (definition && references.has(definition[1])) {
      flushAll();
      localNotes.set(definition[1], definition[2]);
      if (!definitions.has(definition[1])) definitions.set(definition[1], definition[2]);
      continue;
    }

    // 识别 Markdown 引用块：> 摘要 / 作者注释 / 书信
    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushParagraph();
      quoteBuffer.push(quoteMatch[1]);
      continue;
    }
    flushQuote();

    // 识别一级章标题：# 标题 或 第X章
    const h1 = line.match(/^#\s+(.+)$/) || line.match(/^(第[一二三四五六七八九十百千万0-9]+[章回卷节]\s*.*)$/);
    if (h1) {
      pushChapterIfNonEmpty();
      localNotes = new Map();
      curTitle = h1[1].trim();
      curBlocks = [];
      continue;
    }

    // 识别二级小节：## 01 蛋糕
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      flushAll();
      const parts = h2[1].trim().split(/\s+/);
      curBlocks.push({
        id: `blk-${++seq}`,
        type: 'section',
        raw: h2[1].trim(),
        number: parts.length > 1 ? parts[0] : '',
        title: parts.length > 1 ? parts.slice(1).join(' ') : parts[0],
      });
      continue;
    }

    // 识别转场符
    if (/^(-{3,}|\*{3,}|={3,}|·\s*·\s*·)$/.test(line)) {
      flushAll();
      curBlocks.push({ id: `blk-${++seq}`, type: 'scene-break', raw: '' });
      continue;
    }

    if (!joinHardWraps) {
      curBlocks.push({ id: `blk-${++seq}`, type: 'paragraph', raw: line });
      continue;
    }

    if (paragraphBuffer.length > 0) {
      const previous = paragraphBuffer[paragraphBuffer.length - 1];
      if (TERMINAL_PUNCT.test(previous)) {
        // 上一行已是完整句子：下一行另起一段
        flushParagraph();
      } else if (LATIN_TAIL.test(previous) && LATIN_HEAD.test(line)) {
        paragraphBuffer[paragraphBuffer.length - 1] = `${previous} `;
      }
    }
    paragraphBuffer.push(line);
  }

  pushChapterIfNonEmpty();
  if (chapters.length === 0) {
    chapters.push({ title: fallbackTitle, blocks: [] });
  }
  for (const chapter of chapters) {
    for (const block of chapter.blocks) {
      for (const match of block.raw.matchAll(/\[\^(\d+)\]/g)) {
        const value = chapterNotes.get(chapter.blocks)?.get(match[1]) ?? definitions.get(match[1]);
        if (value) (block.footnotes ??= {})[Number(match[1])] = value;
      }
    }
  }
  return chapters;
}

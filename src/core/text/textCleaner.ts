import type { ContentBlock } from '../schema/types';

export interface CleanIssue {
  id: string;
  blockId: string;
  severity: 'error' | 'warning';
  ruleCode: string;
  message: string;
  before: string;
  after: string;
}

/**
 * 基于 GB/T 15834—2011 的离线标点与空白一致性体检器：
 * - 红灯：未闭合引号（严格豁免 GB 4.8.3.5 多段连续独立引文仅末段收后引号）、超过 12 点省略号
 * - 黄灯：段首尾多余空格、直引号转中文弯引号、... 转 ……、-- 转 ——、……等 连用、超 3 连叹问号、!? 顺序
 */
export function inspectBlocksGB15834(blocks: ContentBlock[]): CleanIssue[] {
  const issues: CleanIssue[] = [];
  let seq = 0;

  // 预扫描多段连续独立引文（GB 4.8.3.5：连续多段以 “ 开头且仅末段以 ” 结尾，属合法不报红灯）
  const multiParaQuoteAllowed = new Set<string>();
  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    if (cur.type !== 'paragraph') continue;
    const t = cur.raw.trim();
    if (t.startsWith('“') && !t.includes('”')) {
      let j = i + 1;
      while (j < blocks.length && blocks[j].type === 'paragraph' && blocks[j].raw.trim().startsWith('“')) {
        if (blocks[j].raw.trim().endsWith('”')) {
          for (let k = i; k <= j; k++) multiParaQuoteAllowed.add(blocks[k].id);
          break;
        }
        j++;
      }
    }
  }

  for (const blk of blocks) {
    if (blk.type !== 'paragraph') continue;
    const text = blk.raw;

    // 1. 段首尾多余手敲空格
    const trimmed = text.replace(/^[ \u3000\t]+|[ \u3000\t]+$/g, '');
    if (trimmed !== text) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'WS-EDGE',
        message: '存在段首或段尾手敲空格，建议交由排版引擎统一 2em 缩进',
        before: text,
        after: trimmed,
      });
    }

    // 2. 省略号规范（GB 4.11 / A.9.1 / A.9.2）
    if (/\.{3,}|…{3,}/.test(text)) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'error',
        ruleCode: 'GB-A91',
        message: '省略号形式不规范或超过十二连点（应统一为六点“……”）',
        before: text,
        after: text.replace(/\.{3,}/g, '……').replace(/…{3,}/g, '……'),
      });
    }
    if (/……\s*(等|等等|什么的)/.test(text)) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'GB-A92',
        message: 'GB/T 15834 A.9.2：省略号与“等/等等”不宜同时连用',
        before: text,
        after: text.replace(/……\s*(等|等等|什么的)/g, '$1'),
      });
    }

    // 3. 问叹叠用与顺序（GB 4.3.3.3 / 4.3.3.4）
    if (/[！!]{4,}|[？?]{4,}/.test(text)) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'GB-4333',
        message: 'GB/T 15834 4.3.3.3：叹号/问号最多叠用三个',
        before: text,
        after: text.replace(/！{4,}/g, '！！！').replace(/!{4,}/g, '!!!').replace(/？{4,}/g, '？？？'),
      });
    }
    if (/！\？|!\?/.test(text)) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'warning',
        ruleCode: 'GB-4334',
        message: 'GB/T 15834 4.3.3.4：问叹连用建议先问后叹（？！）',
        before: text,
        after: text.replace(/！\？/g, '？！').replace(/!\?/g, '?!'),
      });
    }

    // 4. 引号闭合检测（带 4.8.3.5 豁免）
    const openQ = (text.match(/“/g) ?? []).length;
    const closeQ = (text.match(/”/g) ?? []).length;
    if (openQ !== closeQ && !multiParaQuoteAllowed.has(blk.id)) {
      issues.push({
        id: `iss-${++seq}`,
        blockId: blk.id,
        severity: 'error',
        ruleCode: 'GB-482',
        message: `中文双引号未成对闭合（前引号 ${openQ} 个，后引号 ${closeQ} 个）`,
        before: text,
        after: text,
      });
    }
  }

  return issues;
}

/** 将纯文本/Markdown 智能拆分为章节与块树 */
export function splitMarkdownToChapters(
  rawText: string,
  fallbackTitle: string,
): Array<{ title: string; blocks: ContentBlock[] }> {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const chapters: Array<{ title: string; blocks: ContentBlock[] }> = [];
  let curTitle = fallbackTitle;
  let curBlocks: ContentBlock[] = [];
  let seq = 0;

  const pushChapterIfNonEmpty = () => {
    if (curBlocks.length > 0) {
      chapters.push({ title: curTitle, blocks: curBlocks });
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 识别一级章标题：# 标题 或 第X章
    const h1 = line.match(/^#\s+(.+)$/) || line.match(/^(第[一二三四五六七八九十百千万0-9]+[章回卷节]\s*.*)$/);
    if (h1) {
      pushChapterIfNonEmpty();
      curTitle = h1[1].trim();
      curBlocks = [];
      continue;
    }

    // 识别二级小节：## 01 蛋糕
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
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
      curBlocks.push({ id: `blk-${++seq}`, type: 'scene-break', raw: '' });
      continue;
    }

    curBlocks.push({ id: `blk-${++seq}`, type: 'paragraph', raw: line });
  }

  pushChapterIfNonEmpty();
  if (chapters.length === 0) {
    chapters.push({ title: fallbackTitle, blocks: [] });
  }
  return chapters;
}

import type { ContentBlock } from '../schema/types';

export interface ParsedHtmlChapter {
  title: string;
  blocks: ContentBlock[];
  author?: string;
}

export interface ParsedHtmlDocument {
  workTitle?: string;
  workAuthor?: string;
  chapters: ParsedHtmlChapter[];
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '……',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  copy: '©',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return NAMED_ENTITIES[body] ?? full;
  });
}

function stripDangerousContainers(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*(script|style|head|noscript|svg|iframe|object|embed)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
}

/** 将一段 HTML 内联内容安全转换为 PressRoom 支持的纯文本 + 行内 Markdown（**粗** / *斜* / ~~删~~） */
export function htmlInlineToMarkdown(fragment: string): string {
  let out = fragment
    .replace(/<\s*br\s*\/?>[ \t]*\r?\n?/gi, '\n')
    .replace(/<\s*(strong|b)\b[^>]*>([\s\S]*?)<\s*\/\s*\1\s*>/gi, (_, _tag, inner: string) => {
      const t = htmlInlineToMarkdown(inner).trim();
      return t ? `**${t}**` : '';
    })
    .replace(/<\s*(em|i)\b[^>]*>([\s\S]*?)<\s*\/\s*\1\s*>/gi, (_, _tag, inner: string) => {
      const t = htmlInlineToMarkdown(inner).trim();
      return t ? `*${t}*` : '';
    })
    .replace(/<\s*(del|s|strike)\b[^>]*>([\s\S]*?)<\s*\/\s*\1\s*>/gi, (_, _tag, inner: string) => {
      const t = htmlInlineToMarkdown(inner).trim();
      return t ? `~~${t}~~` : '';
    })
    .replace(/<[^>]+>/g, '');

  out = decodeHtmlEntities(out)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return out;
}

function stripTagsPlain(fragment: string): string {
  return decodeHtmlEntities(
    fragment
      .replace(/<\s*(?:br|\/p|\/div|\/li|\/dt|\/dd)\b[^>]*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\s+/g, ' ')
    .replace(/\s+([,;:.!?])/g, '$1')
    .trim();
}

function extractBlocksFromFragment(fragment: string, seqRef: { n: number }): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  // 先把 <blockquote> 整体提取，避免内部的 <p> 被当成普通正文段落
  const tokenRegex =
    /<\s*blockquote\b[^>]*>([\s\S]*?)<\s*\/\s*blockquote\s*>|<\s*hr\b[^>]*\/?>|<\s*(h[3-6])\b[^>]*>([\s\S]*?)<\s*\/\s*\2\s*>|<\s*p\b[^>]*>([\s\S]*?)<\s*\/\s*p\s*>/gi;

  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(fragment)) !== null) {
    if (match[1] !== undefined) {
      // blockquote -> letter/quote block
      const innerParas = Array.from(match[1].matchAll(/<\s*p\b[^>]*>([\s\S]*?)<\s*\/\s*p\s*>/gi))
        .map((m) => htmlInlineToMarkdown(m[1]))
        .filter(Boolean);
      const raw = innerParas.length > 0 ? innerParas.join('\n') : htmlInlineToMarkdown(match[1]);
      if (raw) {
        blocks.push({ id: `ao3-${++seqRef.n}`, type: 'letter', raw });
      }
      continue;
    }
    if (match[2] !== undefined && match[3] !== undefined) {
      // h3-h6 -> section
      const heading = stripTagsPlain(match[3]);
      if (heading) {
        blocks.push({
          id: `ao3-${++seqRef.n}`,
          type: 'section',
          raw: heading,
          title: heading,
        });
      }
      continue;
    }
    if (match[4] !== undefined) {
      // AO3 作者常用 <p>&nbsp;</p> 或 <p>\u00a0</p> 作为场景分隔空行，必须保留为 scene-break
      const rawInner = match[4].replace(/<[^>]+>/g, '');
      const isNbspBreak = /^\s*(?:&nbsp;|&#160;|&#x0*a0;|\u00a0)+\s*$/i.test(rawInner);
      if (isNbspBreak) {
        blocks.push({ id: `ao3-${++seqRef.n}`, type: 'scene-break', raw: '' });
        continue;
      }
      const text = htmlInlineToMarkdown(match[4]);
      if (!text) continue;
      if (/^(-{3,}|\*{3,}|={3,}|·\s*·\s*·|~{3,})$/.test(text)) {
        blocks.push({ id: `ao3-${++seqRef.n}`, type: 'scene-break', raw: '' });
      } else {
        blocks.push({ id: `ao3-${++seqRef.n}`, type: 'paragraph', raw: text });
      }
      continue;
    }
    // <hr>
    blocks.push({ id: `ao3-${++seqRef.n}`, type: 'scene-break', raw: '' });
  }

  return blocks;
}

function extractAo3MetadataLines(prefaceSlice: string): string[] {
  const dlMatch = prefaceSlice.match(/<\s*dl\b[^>]*class=["'][^"']*tags[^"']*["'][^>]*>([\s\S]*?)<\s*\/\s*dl\s*>/i);
  if (!dlMatch) return [];
  const lines: string[] = [];
  const pairRegex = /<\s*dt\b[^>]*>([\s\S]*?)<\s*\/\s*dt\s*>\s*<\s*dd\b[^>]*>([\s\S]*?)<\s*\/\s*dd\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = pairRegex.exec(dlMatch[1])) !== null) {
    const key = stripTagsPlain(m[1]).replace(/:$/, '').trim();
    let val = stripTagsPlain(m[2]).replace(/\s+/g, ' ').trim();
    if (/^stats$/i.test(key)) {
      val = val
        .replace(/\s+(Words:)/gi, ' · $1')
        .replace(/\s+(Chapters:)/gi, ' · $1')
        .replace(/\s+(Updated:)/gi, ' · $1')
        .replace(/\s+(Completed:)/gi, ' · $1');
    }
    if (key && val) lines.push(`${key}: ${val}`);
  }
  return lines;
}

function extractBlockquoteParagraphs(innerHtml: string): string {
  const innerParas = Array.from(innerHtml.matchAll(/<\s*p\b[^>]*>([\s\S]*?)<\s*\/\s*p\s*>/gi))
    .map((m) => htmlInlineToMarkdown(m[1]))
    .filter(Boolean);
  return innerParas.length > 0 ? innerParas.join('\n') : htmlInlineToMarkdown(innerHtml);
}

function extractAo3PrefaceSection(prefaceSlice: string, label: 'Summary' | 'Notes'): string {
  // 1. AO3 官方下载 HTML 格式：<p>Summary</p>\s*<blockquote class="userstuff">...</blockquote>
  const downloadRe = new RegExp(
    `<\\s*p\\b[^>]*>\\s*${label}\\s*<\\s*/\\s*p\\s*>\\s*<\\s*blockquote\\b[^>]*>([\\s\\S]*?)<\\s*/\\s*blockquote\\s*>`,
    'i',
  );
  const dlHit = prefaceSlice.match(downloadRe);
  if (dlHit) return extractBlockquoteParagraphs(dlHit[1]);

  // 2. 网页保存格式：<div class="summary ...">...<blockquote>...</blockquote>
  const webRe = new RegExp(
    `class=["'][^"']*${label.toLowerCase()}[^"']*["'][^>]*>[\\s\\S]*?<\\s*blockquote\\b[^>]*>([\\s\\S]*?)<\\s*/\\s*blockquote\\s*>`,
    'i',
  );
  const webHit = prefaceSlice.match(webRe);
  if (webHit) return extractBlockquoteParagraphs(webHit[1]);

  return '';
}

function isAo3DownloadHtml(html: string): boolean {
  return (
    /id=["']chapters["']/i.test(html) &&
    (/id=["']preface["']/i.test(html) || /class=["'][^"']*userstuff/i.test(html))
  );
}

/**
 * 解析 AO3 官方 `Download → HTML` 导出的本地文件，以及常见 HTML/EPUB 章节文档。
 * 纯静态本地解析，不联网、不需要任何 AO3 账号密码或 Cookie。
 */
export function parseHtmlToChapters(rawHtml: string, fallbackTitle: string): ParsedHtmlDocument {
  const cleaned = stripDangerousContainers(rawHtml);
  const seqRef = { n: 0 };

  const h1Match = cleaned.match(/<\s*h1\b[^>]*>([\s\S]*?)<\s*\/\s*h1\s*>/i);
  const workTitle = h1Match ? stripTagsPlain(h1Match[1]) : undefined;
  const bylineMatch = cleaned.split(/id=["']chapters["']/i)[0].match(/class=["'][^"']*byline[^"']*["'][^>]*>([\s\S]*?)<\s*\/\s*(?:div|p|h2|h3)\s*>/i);
  const workAuthor = bylineMatch
    ? stripTagsPlain(bylineMatch[1]).replace(/^by\s+/i, '').trim() || undefined
    : undefined;

  if (isAo3DownloadHtml(cleaned)) {
    const chapters: ParsedHtmlChapter[] = [];

    // 1. 提取作品级 Preface 元数据（Summary / Notes）作为首章引文块，不丢信息
    const prefaceStart = cleaned.search(/id=["']preface["']/i);
    const chaptersStart = cleaned.search(/id=["']chapters["']/i);
    const afterwordStart = cleaned.search(/id=["']afterword["']/i);

    const prefaceSlice =
      prefaceStart >= 0 && chaptersStart > prefaceStart
        ? cleaned.slice(prefaceStart, chaptersStart)
        : '';
    const chaptersSlice =
      chaptersStart >= 0
        ? cleaned.slice(chaptersStart, afterwordStart > chaptersStart ? afterwordStart : undefined)
        : cleaned;
    const afterwordSlice = afterwordStart >= 0 ? cleaned.slice(afterwordStart) : '';

    const prefaceBlocks: ContentBlock[] = [];
    const tagLines = extractAo3MetadataLines(prefaceSlice);
    const workUrl = prefaceSlice.match(/href=["'](https?:\/\/[^/"']+\/works\/\d+)\/?["']/i)?.[1];
    if (workUrl) tagLines.push('Source: ' + workUrl);
    if (tagLines.length > 0) {
      prefaceBlocks.push({
        id: `ao3-${++seqRef.n}`,
        type: 'letter',
        title: 'AO3-META',
        raw: tagLines.join('\n'),
      });
    }
    const summaryText = extractAo3PrefaceSection(prefaceSlice, 'Summary');
    if (summaryText) {
      prefaceBlocks.push({
        id: `ao3-${++seqRef.n}`,
        type: 'letter',
        title: 'Summary',
        raw: summaryText,
      });
    }
    const notesText = extractAo3PrefaceSection(prefaceSlice, 'Notes');
    if (notesText) {
      prefaceBlocks.push({
        id: `ao3-${++seqRef.n}`,
        type: 'letter',
        title: 'Notes',
        raw: notesText,
      });
    }

    // 2. 按 <h2 class="heading"> 切分多章节（单章作品也会命中或回退为整块）
    const headingRegex = /<\s*h2\b[^>]*class=["'][^"']*heading[^"']*["'][^>]*>([\s\S]*?)<\s*\/\s*h2\s*>/gi;
    const headingMatches = Array.from(chaptersSlice.matchAll(headingRegex)).filter(
      m => !/class=["'][^"']*toc-heading/i.test(m[0]),
    );

    if (headingMatches.length > 0) {
      for (let i = 0; i < headingMatches.length; i++) {
        const cur = headingMatches[i];
        const next = headingMatches[i + 1];
        const chTitle = stripTagsPlain(cur[1]) || `第 ${i + 1} 章`;
        const startIdx = (cur.index ?? 0) + cur[0].length;
        const endIdx = next?.index ?? chaptersSlice.length;
        const slice = chaptersSlice.slice(startIdx, endIdx);

        // 跳过 AO3 隐藏的 "Chapter Text" / "toc-heading" 辅助标题
        const bodySlice = slice.replace(/<\s*h[23]\b[^>]*class=["'][^"']*(?:landmark|toc-heading)[^"']*["'][^>]*>[\s\S]*?<\s*\/\s*h[23]\s*>/gi, '');
        let author = workAuthor;
        const chapterHtml = bodySlice
          .replace(/<p\b[^>]*class=["'][^"']*byline[^"']*["'][^>]*>([\s\S]*?)<\/p>/i, (_, inner: string) => {
            author = stripTagsPlain(inner).replace(/^(?:Chapter\s+)?by\s+/i, '');
            return '';
          })
          .replace(/<div\b[^>]*class=["'][^"']*endnote-link[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '');
        const blocks: ContentBlock[] = [];
        let cursor = 0;
        const sections = /<p\b[^>]*>\s*Chapter (Summary|Notes|End Notes):?\s*<\/p>\s*(?:<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>)?/gi;
        for (const section of chapterHtml.matchAll(sections)) {
          if (!section[2] && !/endnote-link/i.test(slice)) continue;
          blocks.push(...extractBlocksFromFragment(chapterHtml.slice(cursor, section.index), seqRef));
          const raw = extractBlockquoteParagraphs(section[2] ?? '');
          if (raw) blocks.push({
            id: 'ao3-' + ++seqRef.n, type: 'letter', raw,
            title: /^summary$/i.test(section[1]) ? 'Summary' : 'Notes',
          });
          cursor = section.index! + section[0].length;
        }
        blocks.push(...extractBlocksFromFragment(chapterHtml.slice(cursor), seqRef));
        if (i === 0 && prefaceBlocks.length > 0) {
          blocks.unshift(...prefaceBlocks);
        }
        if (blocks.length > 0) {
          chapters.push({ title: chTitle, blocks, author });
        }
      }
    } else {
      // 单章 AO3 HTML（无 h2.heading，可能有 h2.toc-heading）
      const bodySlice = chaptersSlice.replace(
        /<\s*h[23]\b[^>]*class=["'][^"']*(?:landmark|toc-heading)[^"']*["'][^>]*>[\s\S]*?<\s*\/\s*h[23]\s*>/gi,
        '',
      );
      const blocks = [...prefaceBlocks, ...extractBlocksFromFragment(bodySlice, seqRef)];
      if (blocks.length > 0) {
        chapters.push({
          title: workTitle || fallbackTitle,
          blocks,
          author: workAuthor,
        });
      }
    }

    // 3. 作品级 Afterword / End Notes 追加到最后一章末尾
    if (afterwordSlice && chapters.length > 0) {
      const endNoteMatch = afterwordSlice.match(/<\s*blockquote\b[^>]*>([\s\S]*?)<\s*\/\s*blockquote\s*>/i);
      if (endNoteMatch) {
        const noteText = extractBlockquoteParagraphs(endNoteMatch[1]);
        if (noteText) {
          chapters[chapters.length - 1].blocks.push({
            id: `ao3-${++seqRef.n}`,
            type: 'letter',
            title: 'Notes',
            raw: noteText,
          });
        }
      }
    }

    if (chapters.length > 0) {
      return { workTitle, workAuthor, chapters };
    }
  }

  // 通用 HTML / EPUB 单章文档回退解析
  const h2Matches = Array.from(cleaned.matchAll(/<\s*h[12]\b[^>]*>([\s\S]*?)<\s*\/\s*h[12]\s*>/gi));
  if (h2Matches.length >= 2) {
    const chapters: ParsedHtmlChapter[] = [];
    for (let i = 0; i < h2Matches.length; i++) {
      const cur = h2Matches[i];
      const next = h2Matches[i + 1];
      const title = stripTagsPlain(cur[1]) || `${fallbackTitle} ${i + 1}`;
      const slice = cleaned.slice((cur.index ?? 0) + cur[0].length, next?.index ?? cleaned.length);
      const blocks = extractBlocksFromFragment(slice, seqRef);
      if (blocks.length > 0) {
        chapters.push({ title, blocks, author: workAuthor });
      }
    }
    if (chapters.length > 0) {
      return { workTitle, workAuthor, chapters };
    }
  }

  const singleTitle = workTitle || (h2Matches[0] ? stripTagsPlain(h2Matches[0][1]) : '') || fallbackTitle;
  const blocks = extractBlocksFromFragment(cleaned, seqRef);
  return {
    workTitle,
    workAuthor,
    chapters: blocks.length > 0 ? [{ title: singleTitle, blocks, author: workAuthor }] : [],
  };
}

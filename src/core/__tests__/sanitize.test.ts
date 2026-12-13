import { describe, expect, it } from 'vitest';
import {
  clampNumber,
  isHexColor,
  safeColor,
  safeId,
  sanitizeBlocks,
  sanitizeDecorLayers,
  sanitizeFilename,
  sanitizeProject,
  sanitizeStyle,
  sanitizeSvgMarkup,
  sanitizeTemplate,
} from '../schema/sanitize';
import { createStandardStyle } from '../style/presets';
import { splitMarkdownToChapters } from '../text/textCleaner';
import { generateTypstSource } from '../typst/generator';
import type { BookProject } from '../schema/types';

function baseProject(): BookProject {
  const style = createStandardStyle();
  return {
    id: 'bk-test',
    schemaVersion: 2,
    createdAt: 1,
    updatedAt: 2,
    isAnthology: false,
    meta: { title: '测试书', author: '作者' },
    chapterOrder: ['ch-1'],
    chapters: {
      'ch-1': { id: 'ch-1', kind: 'chapter', number: '第一章', title: '起点', tags: [], wordCount: 10 },
    },
    style,
    decorLayers: [],
    snapshots: [],
  };
}

describe('本地数据归一 / 注入防护', () => {
  it('only accepts hex colors so nothing can escape into a style attribute', () => {
    expect(safeColor('#9a3412', '#000')).toBe('#9a3412');
    expect(safeColor('#abc', '#000')).toBe('#abc');
    expect(safeColor('red" onmouseover="alert(1)', '#000')).toBe('#000');
    expect(safeColor('url(javascript:alert(1))', '#000')).toBe('#000');
    expect(isHexColor('rgb(1,2,3)')).toBe(false);
  });

  it('clamps numbers and rejects ids that would break a Typst string', () => {
    expect(clampNumber('42', 0, 0, 10)).toBe(10);
    expect(clampNumber(Number.NaN, 7, 0, 10)).toBe(7);
    expect(safeId('decor-1', 'fallback')).toBe('decor-1');
    expect(safeId('decor")#set page(width: 1mm)', 'fallback')).toBe('fallback');
  });

  it('drops invalid blocks instead of letting them reach the renderer', () => {
    const blocks = sanitizeBlocks([
      { id: 'ok', type: 'paragraph', raw: '正常段落' },
      { id: 'bad-type', type: 'explode', raw: 'x' },
      { id: 'missing-raw' },
      'not-an-object',
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].id).toBe('ok');
  });

  it('repairs a stored project: dangling chapters removed, order rebuilt, colors normalized', () => {
    const raw = {
      id: 'bk-1',
      schemaVersion: 1,
      meta: { title: '旧稿', author: '某人' },
      chapterOrder: ['ch-1', 'ch-ghost'],
      chapters: {
        'ch-1': { id: 'ch-1', kind: 'chapter', title: '第一章', tags: [], wordCount: 12 },
        'ch-2': { id: 'ch-2', kind: 'chapter', title: '第二章', tags: [], wordCount: 3 },
        'ch-bad': 'nonsense',
      },
      style: { typography: { accentColor: 'javascript:alert(1)' } },
      decorLayers: [{ id: 'decor")#set page(width: 1mm)', assetId: 'img-1', sizeMm: 99999 }],
    };
    const project = sanitizeProject(raw);
    expect(project).not.toBeNull();
    expect(project!.chapterOrder).toEqual(['ch-1', 'ch-2']);
    expect(project!.style.typography.accentColor).toBe(createStandardStyle().typography.accentColor);
    expect(project!.decorLayers).toHaveLength(0);
  });

  it('rejects unreadable project payloads rather than half-loading them', () => {
    expect(sanitizeProject(null)).toBeNull();
    expect(sanitizeProject({ id: 'bk-x', chapters: {}, chapterOrder: [] })).toBeNull();
    expect(sanitizeProject({ id: 'bad id with spaces', chapters: {} })).toBeNull();
  });

  it('clamps decoration layers into a printable range', () => {
    const layers = sanitizeDecorLayers([
      { id: 'decor-1', assetId: 'img-1', xPct: 9999, yPct: -9999, sizeMm: 5000, opacity: 3, zIndex: 1 },
    ]);
    expect(layers).toHaveLength(1);
    expect(layers[0].xPct).toBe(140);
    expect(layers[0].yPct).toBe(-40);
    expect(layers[0].sizeMm).toBe(420);
    expect(layers[0].opacity).toBe(1);
  });

  it('refuses a shared template without a usable style snapshot', () => {
    expect(sanitizeTemplate({ id: 'tpl-1', name: '坏模板' })).toBeNull();
    const ok = sanitizeTemplate({
      id: 'tpl-2',
      name: '好模板',
      source: 'imported',
      styleSnapshot: { typography: { accentColor: '#123456' } },
    });
    expect(ok).not.toBeNull();
    expect(ok!.styleSnapshot.typography.accentColor).toBe('#123456');
    expect(ok!.source).toBe('imported');
  });

  it('sanitizes export filenames so downloads never fail on path characters', () => {
    expect(sanitizeFilename('我的/书:稿')).toBe('我的-书-稿');
    expect(sanitizeFilename('   ')).toBe('book');
    expect(sanitizeFilename('a'.repeat(200)).length).toBeLessThanOrEqual(80);
  });

  it('keeps generated Typst free of injected code from style or template values', () => {
    const project = baseProject();
    project.style = sanitizeStyle({
      ...project.style,
      typography: { ...project.style.typography, accentColor: '")#set page(width: 1mm)' },
    });
    const source = generateTypstSource(project, { 'ch-1': [{ id: 'b1', type: 'paragraph', raw: '正文' }] }, {
      includeBleed: true,
    });
    expect(source).not.toContain('#set page(width: 1mm)")');
    expect(source).toContain('正文');
  });

  it('strips scripts, event handlers, foreignObject, and dangerous hrefs from SVG markup', () => {
    const dirty =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><foreignObject><div>x</div></foreignObject><a href="javascript:alert(2)"><path d="M0 0L10 10" onclick="hack()"/></a></svg>';
    const clean = sanitizeSvgMarkup(dirty);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/foreignObject/i);
    expect(clean).not.toMatch(/onload|onclick/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).toContain('<path d="M0 0L10 10"');
  });
});

describe('稿件折行识别', () => {
  it('joins hard-wrapped lines in a TXT manuscript into one paragraph', () => {
    const text = '这是一段被记事本\n从中间折断的正文，\n它其实属于同一段。\n\n这是另一段。';
    const [chapter] = splitMarkdownToChapters(text, '测试', { joinHardWraps: true });
    expect(chapter.blocks).toHaveLength(2);
    expect(chapter.blocks[0].raw).toBe('这是一段被记事本从中间折断的正文，它其实属于同一段。');
    expect(chapter.blocks[1].raw).toBe('这是另一段。');
  });

  it('keeps single newlines as separate paragraphs when the option is off (poetry)', () => {
    const [chapter] = splitMarkdownToChapters('第一行\n第二行', '诗', { joinHardWraps: false });
    expect(chapter.blocks.map((block) => block.raw)).toEqual(['第一行', '第二行']);
  });

  it('does not glue two complete sentences together', () => {
    const [chapter] = splitMarkdownToChapters('他说完了。\n她接着说。', '对话', { joinHardWraps: true });
    expect(chapter.blocks).toHaveLength(2);
  });
});

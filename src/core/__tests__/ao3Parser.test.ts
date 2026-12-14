import { describe, expect, it } from 'vitest';
import { parseHtmlToChapters } from '../text/ao3Parser';

const SAMPLE_AO3_HTML = `<!DOCTYPE html>
<html>
<head><title>Rainy Tokyo - AuthorA</title><style>.hidden{display:none}</style></head>
<body>
  <div id="preface">
    <h1>Rainy Tokyo</h1>
    <div class="byline">by <a href="/users/AuthorA">AuthorA</a></div>
    <div class="summary module">
      <p>Summary</p>
      <blockquote class="userstuff"><p>A quiet evening after the rain.</p></blockquote>
    </div>
  </div>
  <div id="chapters" class="userstuff">
    <div class="meta group">
      <h2 class="heading">Chapter 1: Station</h2>
    </div>
    <div class="userstuff">
      <h3 class="landmark heading">Chapter Text</h3>
      <p>She held the <strong>umbrella</strong> and whispered, <em>"Wait for me."</em></p>
      <hr />
      <p>The train pulled away&mdash;leaving only <del>static</del> silence.</p>
      <blockquote><p>Dear friend,<br/>See you tomorrow.</p></blockquote>
    </div>
    <div class="meta group">
      <h2 class="heading">Chapter 2: Dawn</h2>
    </div>
    <div class="userstuff">
      <p>Morning light spilled across the desk.</p>
    </div>
  </div>
  <div id="afterword">
    <div class="end notes">
      <blockquote><p>Thank you for reading!</p></blockquote>
    </div>
  </div>
</body>
</html>`;

describe('AO3 HTML parser', () => {
  it('parses multi-chapter AO3 HTML export with summary, inline formatting, scene breaks, quotes, and end notes', () => {
    const doc = parseHtmlToChapters(SAMPLE_AO3_HTML, 'fallback');
    expect(doc.workTitle).toBe('Rainy Tokyo');
    expect(doc.workAuthor).toBe('AuthorA');
    expect(doc.chapters).toHaveLength(2);

    const ch1 = doc.chapters[0];
    expect(ch1.title).toBe('Chapter 1: Station');
    expect(ch1.blocks[0]).toMatchObject({ type: 'letter', title: 'Summary', raw: 'A quiet evening after the rain.' });
    expect(ch1.blocks[1]).toMatchObject({
      type: 'paragraph',
      raw: 'She held the **umbrella** and whispered, *"Wait for me."*',
    });
    expect(ch1.blocks[2]).toMatchObject({ type: 'scene-break' });
    expect(ch1.blocks[3]).toMatchObject({
      type: 'paragraph',
      raw: 'The train pulled away—leaving only ~~static~~ silence.',
    });
    expect(ch1.blocks[4]).toMatchObject({
      type: 'letter',
      raw: 'Dear friend,\nSee you tomorrow.',
    });

    const ch2 = doc.chapters[1];
    expect(ch2.title).toBe('Chapter 2: Dawn');
    expect(ch2.blocks[0]).toMatchObject({ type: 'paragraph', raw: 'Morning light spilled across the desk.' });
    expect(ch2.blocks[1]).toMatchObject({ type: 'letter', title: 'Notes', raw: 'Thank you for reading!' });
  });

  it('parses real AO3 downloaded HTML (<dl class="tags">, <p>Summary</p>, <p>Notes</p>, <p>nbsp</p> scene breaks)', () => {
    const realDownload = `<!DOCTYPE html><html><body>
      <div id="preface">
        <h2 class="toc-heading">Preface</h2>
        <div class="meta">
          <dl class="tags">
            <dt>Rating:</dt><dd><a href="#">Teen And Up Audiences</a></dd>
            <dt>Fandoms:</dt><dd><a href="#">BanG Dream!</a>, <a href="#">Millsage</a></dd>
            <dt>Relationship:</dt><dd><a href="#">Hamasaki Mahoro/Kotohira Nagi</a></dd>
            <dt>Stats:</dt><dd>Published: 2026-12-06 Words: 15,610 Chapters: 1/1</dd>
          </dl>
          <h1>（凪茉凪） 后会有期</h1>
          <div class="byline">by <a href="#">mint_Meiko</a></div>
          <p>Summary</p>
          <blockquote class="userstuff"><p>二十五岁生日的前一天。<br>
再做几天恋人吧。</p></blockquote>
          <p>Notes</p>
          <blockquote class="userstuff"><p>设定滨崎茉幌26岁。</p><p>旅行公路文。</p></blockquote>
        </div>
      </div>
      <div id="chapters" class="userstuff">
        <h2 class="toc-heading">（凪茉凪） 后会有期</h2>
        <div class="userstuff">
          <p>傻不傻啊。</p><p>\u00a0</p><p>两天前，东京街头。</p>
        </div>
      </div>
    </body></html>`;

    const doc = parseHtmlToChapters(realDownload, 'fallback');
    expect(doc.workTitle).toBe('（凪茉凪） 后会有期');
    expect(doc.workAuthor).toBe('mint_Meiko');
    expect(doc.chapters).toHaveLength(1);
    const blocks = doc.chapters[0].blocks;
    expect(blocks[0]).toMatchObject({ type: 'letter', title: 'AO3-META' });
    expect(blocks[0].raw).toContain('Rating: Teen And Up Audiences');
    expect(blocks[0].raw).toContain('Fandoms: BanG Dream!, Millsage');
    expect(blocks[0].raw).toContain('Relationship: Hamasaki Mahoro/Kotohira Nagi');
    expect(blocks[1]).toMatchObject({ type: 'letter', title: 'Summary', raw: '二十五岁生日的前一天。\n再做几天恋人吧。' });
    expect(blocks[2]).toMatchObject({ type: 'letter', title: 'Notes', raw: '设定滨崎茉幌26岁。\n旅行公路文。' });
    expect(blocks[3]).toMatchObject({ type: 'paragraph', raw: '傻不傻啊。' });
    expect(blocks[4]).toMatchObject({ type: 'scene-break' });
    expect(blocks[5]).toMatchObject({ type: 'paragraph', raw: '两天前，东京街头。' });
  });

  it('strips script/style tags safely and handles single-chapter generic HTML', () => {
    const html = `<html><body><script>alert(1)</script><h1>孤灯</h1><p>第一段正文。</p><p>---</p><p>第二段正文。</p></body></html>`;
    const doc = parseHtmlToChapters(html, 'fallback');
    expect(doc.chapters).toHaveLength(1);
    expect(doc.chapters[0].title).toBe('孤灯');
    expect(doc.chapters[0].blocks.map((b) => b.type)).toEqual(['paragraph', 'scene-break', 'paragraph']);
    expect(doc.chapters[0].blocks[0].raw).toBe('第一段正文。');
  });
});

import serial from '../../../scripts/fixtures/ao3-serial.html?raw';

it('keeps work metadata and orders chapter notes around the body of an unfinished serial', () => {
  const doc = parseHtmlToChapters(serial, 'fallback');
  expect(doc.workTitle).toBe('潮汐表');
  expect(doc.workAuthor).toBe('林舟');
  expect(doc.chapters.map(ch => ch.author)).toEqual(['林舟', '叶青']);
  const [first, second] = doc.chapters;
  expect(first.blocks[0].raw).toContain('https://archiveofourown.org/works/123');
  expect(first.blocks.slice(1).map(b => b.raw)).toEqual([
    '海边的两个清晨。', '第一章摘要', '章前的话', '清晨的**海面**。', '', '帆船离港。', '第一章尾注',
  ]);
  expect(second.blocks.map(b => b.raw)).toEqual(['帆船*归来*。', '全书尾注']);
});

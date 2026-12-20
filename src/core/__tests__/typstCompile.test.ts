import { describe, expect, it } from 'vitest';
import { createBuiltinTemplates } from '../style/presets';
import { generateTypstSource } from '../typst/generator';
import type { BookProject, ContentBlock } from '../schema/types';

interface WasmCompiler {
  reset_shadow(): void;
  add_source(path: string, content: string): void;
  compile(main: string, root: undefined, format: 'pdf', diag: number): Uint8Array;
}

let compilerReady: Promise<WasmCompiler> | null = null;

function getTestCompiler(): Promise<WasmCompiler> {
  if (!compilerReady) {
    compilerReady = (async () => {
      // @ts-expect-error Vitest runs in Node where node:fs is available without @types/node in browser tsconfig
      const fs = (await import('node:fs')) as { readFileSync(p: URL): Uint8Array };
      // @ts-expect-error typst-ts-web-compiler .mjs entry does not ship adjacent .d.ts
      const mod = (await import('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler.mjs')) as {
        default: (arg: { module_or_path: Uint8Array }) => Promise<void>;
        TypstCompilerBuilder: new () => { build(): Promise<WasmCompiler> };
      };
      const wasmUrl = new URL(
        '../../../node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm',
        import.meta.url,
      );
      await mod.default({ module_or_path: fs.readFileSync(wasmUrl) });
      return new mod.TypstCompilerBuilder().build();
    })();
  }
  return compilerReady;
}

const pdfHeader = (bytes: Uint8Array) => new TextDecoder('ascii').decode(bytes.slice(0, 5));

describe('Typst WASM real PDF compilation', () => {
  it('compiles all 5 builtin templates, inline markdown, all block types (including full-page illustrations), and fold mode into valid PDFs', async () => {
    const compiler = await getTestCompiler();
    const templates = createBuiltinTemplates();

    const blocks: ContentBlock[] = [
      { id: 'meta1', type: 'letter', title: 'AO3-META', raw: 'Rating: Teen And Up\nFandoms: BanG Dream!, Millsage\nStats: Words: 15,610' },
      { id: 'sum1', type: 'letter', title: 'Summary', raw: '二十五岁生日的前一天，琴平凪坐上了车。\n再做几天恋人吧。' },
      { id: 'note1', type: 'letter', title: 'Notes', raw: '提前祝凪小妹生日快乐。' },
      { id: 's1', type: 'section', number: '01', title: '起点', raw: '01 起点' },
      { id: 'p1', type: 'paragraph', footnotes: { 1: '印刷注释' }, raw: '我==凌晨==才到家，**加粗**、*斜体*、***加粗斜体***、==**高亮加粗**==、~~删除线~~与脚注[^1]。' },
      { id: 'sb1', type: 'scene-break', raw: '' },
      { id: 'l1', type: 'letter', raw: '见字如晤。\n一切安好。', signature: '友人', date: '秋日' },
      { id: 'pm1', type: 'poem', raw: '第一行诗\n第二行诗' },
      { id: 'im1', type: 'image', raw: '', caption: '文内插图占位', artist: '@画师甲' },
      { id: 'im2', type: 'image', raw: '', fullPage: true, widthPercent: 92, caption: '轻小说独立插图页' },
    ];

    for (const tpl of templates) {
      const project: BookProject = {
        id: `bk-${tpl.id}`,
        schemaVersion: 2,
        createdAt: 0,
        updatedAt: 0,
        isAnthology: true,
        meta: { title: '测试书稿', author: '作者' },
        chapterOrder: ['ch-1'],
        chapters: {
          'ch-1': {
            id: 'ch-1',
            kind: 'chapter',
            number: '第一章',
            title: '一千抽都抽不到角色的游戏\n是否搞错了什么',
            subtitle: '副标题',
            author: '分章作者',
            tags: ['tag1'],
            wordCount: 30,
          },
        },
        colophon: {
          enabled: true,
          placement: 'toc-verso',
          layout: tpl.id === 'builtin-route-modern' ? 'sidebar' : tpl.id === 'builtin-editorial-sans' ? 'ruled' : 'minimal',
          heading: '刊本信息',
          subtitle: 'STAFF',
          rows: [
            { label: '原作', value: '全职高手' },
            { label: '配对', value: '林敬言 × 方锐' },
            { label: '插图', value: '@画师甲' },
          ],
          notice: '仅作同好交流使用，禁止二传二改。',
        },
        style: structuredClone(tpl.styleSnapshot),
        decorLayers: structuredClone(tpl.decorLayers),
        snapshots: [],
      };
      project.style.roles.chapterTitle.offsetMm = { dx: 1, dy: -1 };
      project.style.roles.chapterTitle.trackingEm = 0.15;
      project.style.roles.body.align = 'right';
      project.style.margins.mirrorOddEven = false;
      if (tpl.id === templates[0].id) {
        project.style.toc.titlePageEnabled = true;
        project.style.toc.titlePageVersoBlank = true;
        project.style.toc.titlePageTitle = '自定义扉页书名';
        project.style.toc.titlePageSubtitle = '副标题 · 2026';
      }

      const typ = generateTypstSource(project, { 'ch-1': blocks }, { includeBleed: true });
      compiler.reset_shadow();
      compiler.add_source('/main.typ', typ);
      const pdf = compiler.compile('/main.typ', undefined, 'pdf', 0);
      expect(pdf, `template ${tpl.id} should compile`).toBeInstanceOf(Uint8Array);
      expect(pdf.length).toBeGreaterThan(500);
      expect(pdfHeader(pdf)).toBe('%PDF-');
    }

    const foldStyle = structuredClone(templates[0].styleSnapshot);
    foldStyle.paper.size = 'fold';
    foldStyle.paper.foldKind = 'tri-roll';
    foldStyle.paper.foldPanels = 3;
    foldStyle.paper.foldReserveCoverSide = true;
    foldStyle.paper.foldSheetMm = { width: 297, height: 210 };
    const foldProject: BookProject = {
      id: 'bk-fold',
      schemaVersion: 2,
      createdAt: 0,
      updatedAt: 0,
      isAnthology: false,
      meta: { title: '折页测试', author: '作者' },
      chapterOrder: ['ch-1'],
      chapters: {
        'ch-1': { id: 'ch-1', kind: 'chapter', number: '01', title: '折页', tags: [], wordCount: 20 },
      },
      style: foldStyle,
      decorLayers: [],
      snapshots: [],
    };
    const foldTyp = generateTypstSource(foldProject, { 'ch-1': blocks }, { includeBleed: true });
    compiler.reset_shadow();
    compiler.add_source('/main.typ', foldTyp);
    const foldPdf = compiler.compile('/main.typ', undefined, 'pdf', 0);
    expect(pdfHeader(foldPdf)).toBe('%PDF-');
  });
});

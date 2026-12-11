import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import {
  BUILTIN_FONTS,
  createBuiltinTemplates,
  createStandardStyle,
  detectMissingFonts,
  mergePartialTemplate,
} from '../core/style/presets';
import type {
  BookProject,
  BookStyle,
  CanvasEditMode,
  ChapterMeta,
  ContentBlock,
  DecorationLayer,
  FontDescriptor,
  MissingFontNotice,
  TemplateApplySlices,
  TemplateRecord,
  TextRoleId,
  TextRoleToken,
} from '../core/schema/types';
import { db } from '../infra/db';
import type { ImportedChapterPayload } from '../infra/parsers';

const CN_DIGITS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
function formatChineseChapterNum(n: number): string {
  if (n <= 0) return '';
  if (n < 10) return `第${CN_DIGITS[n]}章`;
  if (n === 10) return '第十章';
  if (n < 20) return `第十${CN_DIGITS[n - 10]}章`;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `第${CN_DIGITS[tens]}十${ones ? CN_DIGITS[ones] : ''}章`;
  }
  return `第${n}章`;
}

function createSampleBook(): {
  project: BookProject;
  blocksMap: Record<string, ContentBlock[]>;
} {
  const now = Date.now();
  const id = `bk-${now}`;
  const ch1Id = 'ch-1';
  const ch2Id = 'ch-2';
  const style = createStandardStyle();
  style.headerFooter.headerEven = '示例书稿 · 秋日笔记';

  const ch1Blocks: ContentBlock[] = [
    { id: 'b1', type: 'section', number: '01', title: '起点', raw: '01 起点' },
    {
      id: 'b2',
      type: 'paragraph',
      raw: '欢迎使用「印室」中文书籍内页排版工作台。你可以在顶部切换「纯预览 / 改文字 / 调间距 / 调装饰」四种互斥模式，彻底告别文字与装饰图的误触。',
    },
    {
      id: 'b3',
      type: 'paragraph',
      raw: '试着在右侧调小正文字号或收紧段距：固定的 3mm 出血线与成品裁切线保持不变，正文会**自动重新填满整个版心大格子**[^1]，后一页的内容也会自然向前补充。',
    },
    { id: 'b4', type: 'scene-break', raw: '' },
    {
      id: 'b5',
      type: 'paragraph',
      raw: '点击顶部「导入稿件」可直接批量拖入你的 .md、.txt 或 .docx 文件；在「书架」中可同时管理多本书籍，并随时开启合志模式为每一篇设置独立作者署名。',
    },
  ];

  const ch2Blocks: ContentBlock[] = [
    { id: 'b6', type: 'section', number: '01', title: '尾声', raw: '01 尾声' },
    {
      id: 'b7',
      type: 'paragraph',
      raw: '在右侧「模板库」中，你可以将当前精心微调好的版心、字体角色、页眉页脚与装饰母版一键另存为个人模板、点星收藏，或导出不含任何正文的 .press-template.json 分享给同好。',
    },
    {
      id: 'b8',
      type: 'paragraph',
      raw: '如果导入他人分享的模板引用了你本机未安装的字体，系统会自动温和提示并安全回退到思源宋体，不会报错崩溃。',
    },
  ];

  const project: BookProject = {
    id,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
    isAnthology: false,
    meta: { title: '示例书稿 · 秋日笔记', author: '作者名', editionNote: '个人志内页排版示例' },
    chapterOrder: [ch1Id, ch2Id],
    chapters: {
      [ch1Id]: { id: ch1Id, kind: 'chapter', number: '第一章', title: '版心与呼吸', author: '作者甲', tags: [], wordCount: 196 },
      [ch2Id]: { id: ch2Id, kind: 'chapter', number: '第二章', title: '模板与送印', author: '作者乙', tags: [], wordCount: 128 },
    },
    style,
    decorLayers: createBuiltinTemplates()[0].decorLayers,
    snapshots: [],
  };

  return { project, blocksMap: { [ch1Id]: ch1Blocks, [ch2Id]: ch2Blocks } };
}

interface PressState {
  hydrated: boolean;
  books: BookProject[];
  activeBookId: string;
  /** 当前打开书籍的分章块树 */
  blocksMap: Record<string, ContentBlock[]>;
  templates: TemplateRecord[];
  customFonts: FontDescriptor[];
  missingFontNotices: MissingFontNotice[];

  // UI 运行态
  mode: CanvasEditMode;
  showGuides: boolean;
  activeChapterId: string;

  // Actions
  hydrate: () => Promise<void>;
  selectBook: (bookId: string) => Promise<void>;
  createNewBook: (title: string, isAnthology: boolean) => Promise<void>;
  deleteBook: (bookId: string) => Promise<void>;
  toggleAnthology: (enabled: boolean) => void;
  updateBookMeta: (patch: Partial<BookProject['meta']>) => void;
  updateChapterMeta: (chapterId: string, patch: Partial<ChapterMeta>) => void;
  addChapter: () => Promise<string | null>;
  deleteChapter: (chapterId: string) => Promise<void>;
  reorderChapters: (fromIndex: number, toIndex: number) => void;
  setChapterBlocks: (chapterId: string, blocks: ContentBlock[]) => void;
  importChapters: (imported: ImportedChapterPayload[], replaceExisting: boolean) => Promise<void>;

  updateStyle: (updater: (style: BookStyle) => void) => void;
  updateRole: (roleId: TextRoleId, patch: Partial<TextRoleToken>) => void;
  updateDecorLayer: (layerId: string, patch: Partial<DecorationLayer>) => void;
  addDecorLayer: (layer: DecorationLayer) => void;
  deleteDecorLayer: (layerId: string) => void;
  duplicateDecorLayer: (layerId: string) => string | null;

  // 模板库：保存 / 收藏 / 导入 / 局部套用
  saveCurrentAsTemplate: (name: string, tags: string[]) => Promise<void>;
  toggleTemplateFavorite: (tplId: string) => Promise<void>;
  importTemplate: (tpl: TemplateRecord) => Promise<void>;
  applyTemplate: (tplId: string, slices: TemplateApplySlices) => void;
  dismissMissingFonts: () => void;
  addLocalFont: (font: FontDescriptor) => void;

  // 模式与视图
  setMode: (mode: CanvasEditMode) => void;
  toggleGuides: () => void;
  setActiveChapter: (chapterId: string) => void;
}

export const usePressStore = create<PressState>()(
  immer((set, get) => {
    const persistActiveBook = () => {
      const s = get();
      const book = s.books.find((b) => b.id === s.activeBookId);
      if (book) {
        void db.projects.put(structuredClone(book));
      }
    };

    const initial = createSampleBook();

    return {
      hydrated: false,
      books: [initial.project],
      activeBookId: initial.project.id,
      blocksMap: initial.blocksMap,
      templates: createBuiltinTemplates(),
      customFonts: [],
      missingFontNotices: [],
      mode: 'preview',
      showGuides: false,
      activeChapterId: initial.project.chapterOrder[0],

      hydrate: async () => {
        try {
          const [storedBooks, storedTemplates] = await Promise.all([
            db.projects.orderBy('updatedAt').reverse().toArray(),
            db.templates.toArray(),
          ]);

          const builtins = createBuiltinTemplates();
          const mergedTemplates = [
            ...builtins.map((b) => {
              const saved = storedTemplates.find((t) => t.id === b.id);
              return saved ? { ...b, favorite: saved.favorite } : b;
            }),
            ...storedTemplates.filter((t) => t.source !== 'builtin'),
          ];

          if (storedBooks.length > 0) {
            const first = storedBooks[0];
            const rows = await db.chapterBlocks.where('projectId').equals(first.id).toArray();
            const map: Record<string, ContentBlock[]> = {};
            for (const row of rows) map[row.chapterId] = row.blocks;

            set((d) => {
              d.hydrated = true;
              d.books = storedBooks;
              d.activeBookId = first.id;
              d.blocksMap = map;
              d.activeChapterId = first.chapterOrder[0] ?? '';
              d.templates = mergedTemplates;
            });
          } else {
            // 首次打开写入示例工程到本地书架
            const cur = get();
            const book = cur.books[0];
            await db.projects.put(structuredClone(book));
            for (const [chId, blocks] of Object.entries(cur.blocksMap)) {
              await db.chapterBlocks.put({
                key: `${book.id}::${chId}`,
                projectId: book.id,
                chapterId: chId,
                blocks: structuredClone(blocks),
                updatedAt: Date.now(),
              });
            }
            set((d) => {
              d.hydrated = true;
              d.templates = mergedTemplates;
            });
          }
        } catch {
          set((d) => {
            d.hydrated = true;
          });
        }
      },

      selectBook: async (bookId) => {
        const rows = await db.chapterBlocks.where('projectId').equals(bookId).toArray();
        const map: Record<string, ContentBlock[]> = {};
        for (const row of rows) map[row.chapterId] = row.blocks;
        set((d) => {
          d.activeBookId = bookId;
          d.blocksMap = map;
          const b = d.books.find((x) => x.id === bookId);
          d.activeChapterId = b?.chapterOrder[0] ?? '';
        });
      },

      createNewBook: async (title, isAnthology) => {
        const now = Date.now();
        const id = `bk-${now}`;
        const chId = `ch-${now}`;
        const style = createStandardStyle();
        style.headerFooter.headerEven = title;

        const newBook: BookProject = {
          id,
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now,
          isAnthology,
          meta: { title, author: isAnthology ? '合志编辑部' : '作者名' },
          chapterOrder: [chId],
          chapters: {
            [chId]: {
              id: chId,
              kind: 'chapter',
              number: '第一章',
              title: '未命名篇章',
              author: isAnthology ? '参与作者 A' : undefined,
              tags: [],
              wordCount: 0,
            },
          },
          style,
          decorLayers: createBuiltinTemplates()[0].decorLayers,
          snapshots: [],
        };
        const initBlocks: ContentBlock[] = [
          { id: `b-${now}`, type: 'paragraph', raw: '在此开始写作，或点击顶栏「导入稿件」拖入你的 .md / .txt / .docx 文档。' },
        ];

        await db.projects.put(newBook);
        await db.chapterBlocks.put({
          key: `${id}::${chId}`,
          projectId: id,
          chapterId: chId,
          blocks: initBlocks,
          updatedAt: now,
        });

        set((d) => {
          d.books.unshift(newBook);
          d.activeBookId = id;
          d.blocksMap = { [chId]: initBlocks };
          d.activeChapterId = chId;
        });
      },

      deleteBook: async (bookId) => {
        const s = get();
        if (s.books.length <= 1) return;
        await db.projects.delete(bookId);
        await db.chapterBlocks.where('projectId').equals(bookId).delete();
        const remaining = s.books.filter((b) => b.id !== bookId);
        const nextId = s.activeBookId === bookId ? remaining[0].id : s.activeBookId;
        set((d) => {
          d.books = remaining;
        });
        await get().selectBook(nextId);
      },

      toggleAnthology: (enabled) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            b.isAnthology = enabled;
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      updateBookMeta: (patch) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            Object.assign(b.meta, patch);
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      updateChapterMeta: (chapterId, patch) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b && b.chapters[chapterId]) {
            Object.assign(b.chapters[chapterId], patch);
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      addChapter: async () => {
        const s = get();
        const book = s.books.find((b) => b.id === s.activeBookId);
        if (!book) return null;
        const now = Date.now();
        const chId = `ch-${now}`;
        const nextNum = formatChineseChapterNum(book.chapterOrder.length + 1);
        const initBlocks: ContentBlock[] = [
          { id: `blk-${now}`, type: 'paragraph', raw: '在此输入新章节正文，切至「改文字」即可直接编辑。' },
        ];
        await db.chapterBlocks.put({
          key: `${book.id}::${chId}`,
          projectId: book.id,
          chapterId: chId,
          blocks: initBlocks,
          updatedAt: now,
        });
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            b.chapterOrder.push(chId);
            b.chapters[chId] = {
              id: chId,
              kind: 'chapter',
              number: nextNum,
              title: '未命名新章',
              author: b.isAnthology ? b.meta.author : undefined,
              tags: [],
              wordCount: 24,
            };
            b.updatedAt = now;
          }
          d.blocksMap[chId] = initBlocks;
          d.activeChapterId = chId;
        });
        persistActiveBook();
        return chId;
      },

      deleteChapter: async (chapterId) => {
        const s = get();
        const book = s.books.find((b) => b.id === s.activeBookId);
        if (!book || book.chapterOrder.length <= 1) return;
        await db.chapterBlocks.delete(`${book.id}::${chapterId}`);
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (!b) return;
          b.chapterOrder = b.chapterOrder.filter((id) => id !== chapterId);
          delete b.chapters[chapterId];
          delete d.blocksMap[chapterId];
          // 同步刷新常规「第X章」序号
          b.chapterOrder.forEach((id, idx) => {
            const c = b.chapters[id];
            if (c && c.number && /^第[〇一二三四五六七八九十0-9]+章$/.test(c.number)) {
              c.number = formatChineseChapterNum(idx + 1);
            }
          });
          if (d.activeChapterId === chapterId) {
            d.activeChapterId = b.chapterOrder[0] ?? '';
          }
          b.updatedAt = Date.now();
        });
        persistActiveBook();
      },

      reorderChapters: (fromIndex, toIndex) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (!b) return;
          if (
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= b.chapterOrder.length ||
            toIndex >= b.chapterOrder.length ||
            fromIndex === toIndex
          ) {
            return;
          }
          const [moved] = b.chapterOrder.splice(fromIndex, 1);
          b.chapterOrder.splice(toIndex, 0, moved);
          b.chapterOrder.forEach((id, idx) => {
            const c = b.chapters[id];
            if (c && c.number && /^第[〇一二三四五六七八九十0-9]+章$/.test(c.number)) {
              c.number = formatChineseChapterNum(idx + 1);
            }
          });
          b.updatedAt = Date.now();
        });
        persistActiveBook();
      },

      setChapterBlocks: (chapterId, blocks) => {
        const bookId = get().activeBookId;
        const wordCount = blocks.reduce((acc, b) => acc + b.raw.replace(/\s+/g, '').length, 0);
        set((d) => {
          d.blocksMap[chapterId] = blocks;
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b && b.chapters[chapterId]) {
            b.chapters[chapterId].wordCount = wordCount;
            b.updatedAt = Date.now();
          }
        });
        void db.chapterBlocks.put({
          key: `${bookId}::${chapterId}`,
          projectId: bookId,
          chapterId,
          blocks: structuredClone(blocks),
          updatedAt: Date.now(),
        });
        persistActiveBook();
      },

      importChapters: async (imported, replaceExisting) => {
        const s = get();
        const book = s.books.find((b) => b.id === s.activeBookId);
        if (!book || imported.length === 0) return;

        const now = Date.now();
        const newOrder = replaceExisting ? [] : [...book.chapterOrder];
        const newChapters: Record<string, ChapterMeta> = replaceExisting ? {} : { ...book.chapters };
        const newBlocksMap: Record<string, ContentBlock[]> = replaceExisting ? {} : { ...s.blocksMap };

        if (replaceExisting) {
          await db.chapterBlocks.where('projectId').equals(book.id).delete();
        }

        for (let i = 0; i < imported.length; i++) {
          const item = imported[i];
          const chId = `ch-${now}-${i}`;
          newOrder.push(chId);
          newChapters[chId] = {
            id: chId,
            kind: 'chapter',
            number: formatChineseChapterNum(newOrder.length),
            title: item.title,
            author: book.isAnthology ? book.meta.author : undefined,
            tags: [],
            wordCount: item.wordCount,
          };
          newBlocksMap[chId] = item.blocks;
          await db.chapterBlocks.put({
            key: `${book.id}::${chId}`,
            projectId: book.id,
            chapterId: chId,
            blocks: structuredClone(item.blocks),
            updatedAt: now,
          });
        }

        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            b.chapterOrder = newOrder;
            b.chapters = newChapters;
            b.updatedAt = now;
          }
          d.blocksMap = newBlocksMap;
          d.activeChapterId = newOrder[0] ?? '';
        });
        persistActiveBook();
      },

      updateStyle: (updater) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            updater(b.style);
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      updateRole: (roleId, patch) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            Object.assign(b.style.roles[roleId], patch);
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      updateDecorLayer: (layerId, patch) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          const layer = b?.decorLayers.find((l) => l.id === layerId);
          if (layer) {
            Object.assign(layer, patch);
            if (b) b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      addDecorLayer: (layer) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            b.decorLayers.push(layer);
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      deleteDecorLayer: (layerId) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            b.decorLayers = b.decorLayers.filter((l) => l.id !== layerId);
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      duplicateDecorLayer: (layerId) => {
        let createdId: string | null = null;
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          const orig = b?.decorLayers.find((l) => l.id === layerId);
          if (b && orig) {
            createdId = `decor-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
            b.decorLayers.push({
              ...structuredClone(orig),
              id: createdId,
              name: `${orig.name} 副本`,
              xPct: Math.min(82, orig.xPct + 4),
              yPct: Math.min(84, orig.yPct + 4),
            });
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
        return createdId;
      },

      saveCurrentAsTemplate: async (name, tags) => {
        const s = get();
        const book = s.books.find((b) => b.id === s.activeBookId);
        if (!book) return;
        const now = Date.now();
        const requiredFontIds = Array.from(
          new Set(Object.values(book.style.roles).map((r) => r.fontId)),
        );
        const tpl: TemplateRecord = {
          id: `tpl-user-${now}`,
          name: name.trim() || '我的自定义模板',
          source: 'user-created',
          favorite: true,
          tags,
          author: book.meta.author,
          createdAt: now,
          updatedAt: now,
          styleSnapshot: structuredClone(book.style),
          decorLayers: structuredClone(book.decorLayers),
          requiredFontIds,
        };
        await db.templates.put(tpl);
        set((d) => {
          d.templates.push(tpl);
        });
      },

      toggleTemplateFavorite: async (tplId) => {
        set((d) => {
          const t = d.templates.find((x) => x.id === tplId);
          if (t) t.favorite = !t.favorite;
        });
        const updated = get().templates.find((x) => x.id === tplId);
        if (updated) await db.templates.put(structuredClone(updated));
      },

      importTemplate: async (tpl) => {
        await db.templates.put(structuredClone(tpl));
        set((d) => {
          d.templates.push(tpl);
        });
      },

      applyTemplate: (tplId, slices) => {
        const s = get();
        const tpl = s.templates.find((t) => t.id === tplId);
        const book = s.books.find((b) => b.id === s.activeBookId);
        if (!tpl || !book) return;

        const merged = mergePartialTemplate(book.style, book.decorLayers, tpl, slices);
        const available = new Set([
          ...BUILTIN_FONTS.map((f) => f.id),
          ...s.customFonts.map((f) => f.id),
        ]);
        const { sanitizedStyle, missing } = detectMissingFonts(merged.style, available);

        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            b.style = sanitizedStyle;
            b.decorLayers = merged.decorLayers;
            b.updatedAt = Date.now();
          }
          d.missingFontNotices = missing;
        });
        persistActiveBook();
      },

      dismissMissingFonts: () => {
        set((d) => {
          d.missingFontNotices = [];
        });
      },

      addLocalFont: (font) => {
        set((d) => {
          d.customFonts.push(font);
        });
      },

      setMode: (mode) => {
        set((d) => {
          d.mode = mode;
        });
      },

      toggleGuides: () => {
        set((d) => {
          d.showGuides = !d.showGuides;
        });
      },

      setActiveChapter: (chapterId) => {
        set((d) => {
          d.activeChapterId = chapterId;
        });
      },
    };
  }),
);

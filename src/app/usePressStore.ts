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
  ColophonConfig,
  ContentBlock,
  CoverMockupConfig,
  DecorationLayer,
  FontDescriptor,
  MissingFontNotice,
  TemplateApplySlices,
  TemplateRecord,
  TextRoleId,
  TextRoleToken,
} from '../core/schema/types';
import { db, type AssetRow, type ChapterBlocksRow } from '../infra/db';
import { createProjectWriter } from '../infra/projectWrites';
import { readFontFamily } from '../engine/localFonts';
import type { ImportedChapterPayload } from '../infra/parsers';
import { countBodyWords } from '../core/text/wordCount';
import { fixPunctuationFormatting } from '../core/text/textCleaner';
import {
  sanitizeBlocks,
  sanitizeFontDescriptor,
  sanitizeProject,
  sanitizeStyle,
  sanitizeTemplate,
} from '../core/schema/sanitize';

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
      footnotes: { 1: '版心是页面中用于排印正文的区域。' },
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
    schemaVersion: 2,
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

/** IndexedDB 写失败必须让用户看见，而不是安静地当作已保存 */
export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export type UndoEntry =
  | { kind: 'style'; bookId: string; style: BookStyle; decorLayers: DecorationLayer[]; label: string }
  | { kind: 'import'; bookId: string; meta: BookProject['meta']; headerEven: string; chapterOrder: string[]; chapters: BookProject['chapters']; blocksMap: Record<string, ContentBlock[]>; label: string }
  | { kind: 'blocks'; bookId: string; chapterId: string; blocks: ContentBlock[]; label: string }
  | {
      kind: 'chapter';
      bookId: string;
      chapter: ChapterMeta;
      index: number;
      blocks: ContentBlock[];
      label: string;
    }
  | {
      kind: 'multi';
      bookId: string;
      entries: Array<{ chapterId: string; blocks: ContentBlock[] }>;
      label: string;
    };

function describeDbError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'QuotaExceededError' || /quota/i.test(err.message)) {
      return '浏览器本地存储空间不足，本次修改没有写入。请先导出工程备份，再清理不再使用的装饰图。';
    }
    if (err.name === 'InvalidStateError' || /blocked|version/i.test(err.message)) {
      return '本地数据库被其他标签页占用或版本冲突，本次修改没有写入。请关闭其他 PressRoom 标签页后重试。';
    }
    return `本地保存失败：${err.message}`;
  }
  return '本地保存失败：未知错误';
}

function fontDescriptorFromRow(row: AssetRow): FontDescriptor | null {
  if (!row.meta) return null;
  try {
    return sanitizeFontDescriptor(JSON.parse(row.meta));
  } catch {
    return null;
  }
}

/** 申请持久化存储：把来源标记为 persistent，浏览器清理空间时不会优先淘汰书稿 */
async function requestPersistentStorage(): Promise<void> {
  try {
    if (!navigator.storage?.persist || !navigator.storage.persisted) return;
    if (await navigator.storage.persisted()) return;
    await navigator.storage.persist();
  } catch {
    // 不支持或被拒绝时保持原样，不影响使用
  }
}

interface PressState {
  hydrated: boolean;
  books: BookProject[];
  /** 回收站中的书（软删除，可恢复） */
  trashedBooks: BookProject[];
  activeBookId: string;
  /** 当前打开书籍的分章块树 */
  blocksMap: Record<string, ContentBlock[]>;
  templates: TemplateRecord[];
  customFonts: FontDescriptor[];
  missingFontNotices: MissingFontNotice[];

  // 保存状态
  saveState: SaveState;
  saveError: string;
  hydrateError: string;
  undoStack: UndoEntry[];

  // UI 运行态
  mode: CanvasEditMode;
  showGuides: boolean;
  activeChapterId: string;

  // Actions
  hydrate: () => Promise<void>;
  retryActiveSave: () => void;
  pendingChapterRows: () => ChapterBlocksRow[];
  selectBook: (bookId: string) => Promise<void>;
  createNewBook: (title: string, isAnthology: boolean) => Promise<void>;
  deleteBook: (bookId: string) => Promise<boolean>;
  restoreBook: (bookId: string) => Promise<void>;
  purgeBook: (bookId: string) => Promise<void>;
  cleanupOrphanAssets: () => Promise<number>;
  toggleAnthology: (enabled: boolean) => void;
  updateBookMeta: (patch: Partial<BookProject['meta']>) => void;
  updateBookCover: (patch: Partial<CoverMockupConfig>) => void;
  updateBookColophon: (patch: Partial<ColophonConfig>) => void;
  updateChapterMeta: (chapterId: string, patch: Partial<ChapterMeta>) => void;
  addChapter: () => Promise<string | null>;
  deleteChapter: (chapterId: string) => Promise<boolean>;
  reorderChapters: (fromIndex: number, toIndex: number) => void;
  setChapterBlocks: (chapterId: string, blocks: ContentBlock[]) => void;
  undoLastEdit: () => Promise<string | null>;
  fixBookPunctuation: () => Promise<number>;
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
  addLocalFont: (font: FontDescriptor, bytes?: ArrayBuffer) => Promise<void>;
  loadLocalFonts: () => Promise<Array<{ descriptor: FontDescriptor; bytes: ArrayBuffer }>>;

  // 模式与视图
  setMode: (mode: CanvasEditMode) => void;
  toggleGuides: () => void;
  setActiveChapter: (chapterId: string) => void;
}

export const usePressStore = create<PressState>()(
  immer((set, get) => {
    const setSaveState = (next: SaveState, error = '') =>
      set((d) => {
        d.saveState = next;
        d.saveError = next === 'error' ? error : '';
      });

    const projectWriter = createProjectWriter();
    const dirtyChapters = new Map<string, ChapterBlocksRow>();
    let pendingWrites = 0;
    let hydrateTask: Promise<void> | undefined;
    let selection = 0;
    const writeBook = async (book: BookProject, options: NonNullable<Parameters<typeof projectWriter.write>[1]> = {}): Promise<boolean> => {
      const dirty = [...dirtyChapters.values()].filter((row) => row.projectId === book.id);
      const rows = new Map(
        dirty.filter((row) => !options.purge && !options.replaceChapters && Object.hasOwn(book.chapters, row.chapterId))
          .map((row) => [row.key, row]),
      );
      for (const row of options.rows ?? []) rows.set(row.key, row);
      if (++pendingWrites === 1) setSaveState('saving');
      try {
        await projectWriter.write(book, { ...options, rows: [...rows.values()] });
        for (const row of dirty) {
          if (dirtyChapters.get(row.key) === row) dirtyChapters.delete(row.key);
        }
        if (pendingWrites === 1) {
          if (dirtyChapters.size === 0) setSaveState('saved');
          else setSaveState('error', '还有其他书稿中的正文未保存。切换到对应书稿重试，或导出工程备份。');
        }
        return true;
      } catch (err) {
        setSaveState('error', describeDbError(err));
        return false;
      } finally {
        pendingWrites--;
      }
    };

    /** 书稿 + 块树双写；任一步失败都会把错误亮到顶栏，而不是静默当作已保存 */
    const persistActiveBook = () => {
      const s = get();
      const book = s.books.find((b) => b.id === s.activeBookId);
      if (book) void writeBook(book);
    };

    const pushUndo = (entry: UndoEntry) =>
      set((d) => {
        d.undoStack.push(entry);
        if (d.undoStack.length > 40) d.undoStack.splice(0, d.undoStack.length - 40);
      });

    let lastStyleUndoAt = 0;
    let lastStyleUndoLabel = '';
    /** 连续拖动滑块时 800ms 内合并为一条撤销记录，避免刷爆 40 步撤销栈 */
    const pushStyleUndo = (label: string) => {
      const s = get();
      const book = s.books.find((b) => b.id === s.activeBookId);
      if (!book) return;
      const now = Date.now();
      const last = s.undoStack.at(-1);
      if (
        last &&
        last.kind === 'style' &&
        last.bookId === book.id &&
        lastStyleUndoLabel === label &&
        now - lastStyleUndoAt < 800
      ) {
        lastStyleUndoAt = now;
        return;
      }
      lastStyleUndoAt = now;
      lastStyleUndoLabel = label;
      pushUndo({
        kind: 'style',
        bookId: book.id,
        style: structuredClone(book.style),
        decorLayers: structuredClone(book.decorLayers),
        label,
      });
    };

    const blockRow = (bookId: string, chapterId: string, blocks: ContentBlock[]): ChapterBlocksRow => ({
      key: `${bookId}::${chapterId}`, projectId: bookId, chapterId, blocks, updatedAt: Date.now(),
    });

    const applyBlocks = (bookId: string, chapterId: string, blocks: ContentBlock[]) => {
      const safeBlocks = sanitizeBlocks(blocks);
      const wordCount = countBodyWords(safeBlocks);
      set((d) => {
        if (d.activeBookId === bookId) d.blocksMap[chapterId] = safeBlocks;
        const book = d.books.find((b) => b.id === bookId);
        if (book && book.chapters[chapterId]) {
          book.chapters[chapterId].wordCount = wordCount;
          book.updatedAt = Date.now();
        }
      });
      const book = get().books.find((b) => b.id === bookId);
      if (book) {
        const row = blockRow(bookId, chapterId, safeBlocks);
        dirtyChapters.set(row.key, row);
        void writeBook(book);
      }
    };

    const initial = createSampleBook();

    return {
      hydrated: false,
      books: [initial.project],
      trashedBooks: [],
      activeBookId: initial.project.id,
      blocksMap: initial.blocksMap,
      templates: createBuiltinTemplates(),
      customFonts: [],
      missingFontNotices: [],
      saveState: 'idle',
      saveError: '',
      hydrateError: '',
      undoStack: [],
      mode: 'preview',
      showGuides: false,
      activeChapterId: initial.project.chapterOrder[0],

      hydrate: () => (hydrateTask ??= (async () => {
        try {
          const [storedBookRows, storedTemplateRows, storedFontRows] = await Promise.all([
            db.projects.orderBy('updatedAt').reverse().toArray(),
            db.templates.toArray(),
            db.assets.where('kind').equals('font').toArray(),
          ]);

          projectWriter.remember(storedBookRows);
          dirtyChapters.clear();
          // 历史数据可能来自旧版本或被手改过：逐条归一，坏记录丢弃而不是整库失败
          const books: BookProject[] = [];
          const trashedBooks: BookProject[] = [];
          for (const row of storedBookRows) {
            const project = sanitizeProject(row);
            if (!project) continue;
            (project.trashedAt ? trashedBooks : books).push(project);
          }

          const customFonts: FontDescriptor[] = [];
          for (const row of storedFontRows) {
            const descriptor = fontDescriptorFromRow(row);
            if (descriptor) customFonts.push(descriptor);
          }

          const builtins = createBuiltinTemplates();
          const favoriteById = new Map(storedTemplateRows.map((row) => [row.id, row.favorite === true]));
          const mergedTemplates: TemplateRecord[] = [
            ...builtins.map((b) => ({ ...b, favorite: favoriteById.get(b.id) ?? b.favorite })),
            ...storedTemplateRows
              .filter((row) => row.source !== 'builtin')
              .map((row) => sanitizeTemplate(row))
              .filter((tpl): tpl is TemplateRecord => !!tpl),
          ];

          if (books.length > 0) {
            const first = books[0];
            const rows = await db.chapterBlocks.where('projectId').equals(first.id).toArray();
            const map: Record<string, ContentBlock[]> = {};
            for (const row of rows) map[row.chapterId] = sanitizeBlocks(row.blocks);

            set((d) => {
              d.hydrated = true;
              d.books = books;
              d.trashedBooks = trashedBooks;
              d.activeBookId = first.id;
              d.blocksMap = map;
              d.activeChapterId = first.chapterOrder[0] ?? '';
              d.templates = mergedTemplates;
              d.customFonts = customFonts;
              d.hydrateError = '';
            });
          } else {
            // 首次打开写入示例工程到本地书架
            const cur = get();
            const book = cur.books[0];
            await projectWriter.write(book, {
              create: true,
              rows: Object.entries(cur.blocksMap).map(([chId, blocks]) => blockRow(book.id, chId, blocks)),
            });
            set((d) => {
              d.hydrated = true;
              d.trashedBooks = trashedBooks;
              d.templates = mergedTemplates;
              d.customFonts = customFonts;
              d.hydrateError = '';
            });
          }
          void requestPersistentStorage();
        } catch (err) {
          // 读不出来时不要假装成功：保留示例书在内存里，同时把原因亮出来
          set((d) => {
            d.hydrated = true;
            d.hydrateError = describeDbError(err);
          });
        }
      })().finally(() => { hydrateTask = undefined; })),

      retryActiveSave: persistActiveBook,
      pendingChapterRows: () => [...dirtyChapters.values()],

      selectBook: async (bookId) => {
        const request = ++selection;
        const map: Record<string, ContentBlock[]> = {};
        try {
          const rows = await db.chapterBlocks.where('projectId').equals(bookId).toArray();
          for (const row of rows) map[row.chapterId] = sanitizeBlocks(row.blocks);
        } catch (err) {
          set((d) => {
            d.hydrateError = describeDbError(err);
          });
          return;
        }
        if (request !== selection) return;
        for (const row of dirtyChapters.values()) {
          if (row.projectId === bookId) map[row.chapterId] = row.blocks;
        }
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
          schemaVersion: 2,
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

        if (!(await writeBook(newBook, { create: true, rows: [blockRow(id, chId, initBlocks)] }))) return;

        set((d) => {
          d.books.unshift(newBook);
          d.activeBookId = id;
          d.blocksMap = { [chId]: initBlocks };
          d.activeChapterId = chId;
        });
      },

      deleteBook: async (bookId) => {
        const s = get();
        if (s.books.length <= 1) return false;
        const book = s.books.find((b) => b.id === bookId);
        if (!book) return false;

        // 软删除：先落库成回收站记录，书架只是不再显示它，误删可恢复
        const trashed: BookProject = {
          ...structuredClone(book),
          trashedAt: Date.now(),
          updatedAt: Date.now(),
        };
        if (!(await writeBook(trashed))) return false;

        const remaining = s.books.filter((b) => b.id !== bookId);
        set((d) => {
          d.books = remaining;
          d.trashedBooks.unshift(trashed);
          d.undoStack = d.undoStack.filter((entry) => entry.bookId !== bookId);
        });
        if (s.activeBookId === bookId) await get().selectBook(remaining[0].id);
        return true;
      },

      restoreBook: async (bookId) => {
        const book = get().trashedBooks.find((b) => b.id === bookId);
        if (!book) return;
        const restored: BookProject = { ...structuredClone(book), updatedAt: Date.now() };
        delete restored.trashedAt;
        if (!(await writeBook(restored))) return;
        set((d) => {
          d.trashedBooks = d.trashedBooks.filter((b) => b.id !== bookId);
          d.books.unshift(restored);
        });
        await get().selectBook(bookId);
      },

      purgeBook: async (bookId) => {
        const book = get().trashedBooks.find((candidate) => candidate.id === bookId);
        if (!book || !(await writeBook(book, { purge: true }))) return;
        set((d) => {
          d.trashedBooks = d.trashedBooks.filter((candidate) => candidate.id !== bookId);
          d.undoStack = d.undoStack.filter((entry) => entry.bookId !== bookId);
        });
        await get().cleanupOrphanAssets();
      },

      /** 清理不再被任何书或模板引用的装饰图/字体素材，避免 IndexedDB 无限膨胀 */
      cleanupOrphanAssets: async () => {
        const s = get();
        // 书架没读完整时不要回收素材，否则可能把还在用的图片/字体删掉
        if (s.hydrateError) return 0;
        try {
          return await db.transaction('rw', db.projects, db.templates, db.chapterBlocks, db.assets, async () => {
            const [books, templates, chapters, assets] = await Promise.all([
              db.projects.toArray(), db.templates.toArray(), db.chapterBlocks.toArray(), db.assets.toArray(),
            ]);
            const referenced = new Set<string>();
            for (const owner of [...books, ...templates, ...s.books, ...s.trashedBooks, ...s.templates]) {
              for (const layer of owner.decorLayers ?? []) referenced.add(layer.assetId);
              if ('cover' in owner && owner.cover) {
                for (const cid of [
                  owner.cover.frontAssetId,
                  owner.cover.backAssetId,
                  owner.cover.spineBgAssetId,
                  owner.cover.fullSpreadAssetId,
                ]) {
                  if (cid) referenced.add(cid);
                }
              }
            }
            for (const row of chapters) {
              for (const block of row.blocks) if (block.assetId) referenced.add(block.assetId);
            }
            // An upload in another tab may be between saving the asset and attaching its layer.
            const gracePeriod = Date.now() - 60_000;
            const orphanIds = assets
              .filter((asset) => (asset.kind === 'image' || asset.kind === 'cover') && asset.createdAt < gracePeriod && !referenced.has(asset.id))
              .map((asset) => asset.id);
            await db.assets.bulkDelete(orphanIds);
            return orphanIds.length;
          });
        } catch {
          return 0;
        }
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

      updateBookCover: (patch) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            const base: CoverMockupConfig = b.cover ?? {
              mode: 'full-spread',
              bgColor: '#f4f1ea',
              spineColor: '#292524',
              zoom: 1,
              offsetX: 0,
              offsetY: 0,
            };
            b.cover = { ...base, ...patch };
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
      },

      updateBookColophon: (patch) => {
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            const base: ColophonConfig = b.colophon ?? {
              enabled: false,
              placement: 'toc-verso',
              layout: 'minimal',
              heading: '刊本信息',
              subtitle: 'STAFF',
              rows: [],
              notice: '',
            };
            b.colophon = { ...base, ...patch };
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
        const chapter: ChapterMeta = {
          id: chId, kind: 'chapter', number: nextNum, title: '未命名新章',
          tags: [], wordCount: countBodyWords(initBlocks),
        };
        const updated = { ...book, chapterOrder: [...book.chapterOrder, chId],
          chapters: { ...book.chapters, [chId]: chapter }, updatedAt: now };
        if (!(await writeBook(updated, { rows: [blockRow(book.id, chId, initBlocks)] }))) return null;
        set((d) => {
          const target = d.books.find((candidate) => candidate.id === book.id);
          if (target) {
            target.chapterOrder = updated.chapterOrder;
            target.chapters[chId] = chapter;
            target.updatedAt = now;
          }
          if (d.activeBookId === book.id) {
            d.blocksMap[chId] = initBlocks;
            d.activeChapterId = chId;
          }
        });
        return chId;
      },

      deleteChapter: async (chapterId) => {
        const s = get();
        const book = s.books.find((b) => b.id === s.activeBookId);
        if (!book || book.chapterOrder.length <= 1) return false;
        const index = book.chapterOrder.indexOf(chapterId);
        const chapter = book.chapters[chapterId];
        if (!chapter || index < 0) return false;
        const blocks = structuredClone(s.blocksMap[chapterId] ?? []);

        const chapterOrder = book.chapterOrder.filter((id) => id !== chapterId);
        const chapters = { ...book.chapters };
        delete chapters[chapterId];
        chapterOrder.forEach((id, position) => {
          const remaining = chapters[id];
          if (remaining?.number && /^第[〇一二三四五六七八九十0-9]+章$/.test(remaining.number)) {
            chapters[id] = { ...remaining, number: formatChineseChapterNum(position + 1) };
          }
        });
        const updated = { ...book, chapterOrder, chapters, updatedAt: Date.now() };
        if (!(await writeBook(updated, { removeChapterId: chapterId }))) return false;
        pushUndo({ kind: 'chapter', bookId: book.id, chapter, index, blocks, label: `删除章节「${chapter.title}」` });
        set((d) => {
          const target = d.books.find((candidate) => candidate.id === book.id);
          if (target) Object.assign(target, { chapterOrder, chapters, updatedAt: updated.updatedAt });
          if (d.activeBookId !== book.id) return;
          delete d.blocksMap[chapterId];
          if (d.activeChapterId === chapterId) d.activeChapterId = chapterOrder[0] ?? '';
        });
        return true;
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
        const state = get();
        const bookId = state.activeBookId;
        const previous = state.blocksMap[chapterId] ?? [];
        if (previous === blocks) return;
        const title = state.books.find((b) => b.id === bookId)?.chapters[chapterId]?.title ?? '本章';
        pushUndo({
          kind: 'blocks',
          bookId,
          chapterId,
          blocks: structuredClone(previous),
          label: `编辑「${title}」`,
        });
        applyBlocks(bookId, chapterId, blocks);
      },

      undoLastEdit: async () => {
        const entry = get().undoStack.at(-1);
        if (!entry || pendingWrites > 0) return null;
        const book = get().books.find((candidate) => candidate.id === entry.bookId);
        if (!book) return null;
        const removeUndo = () => {
          const index = get().undoStack.indexOf(entry);
          if (index >= 0) set((draft) => { draft.undoStack.splice(index, 1); });
        };
        if (entry.kind === 'style') {
          const updated = { ...book, style: entry.style, decorLayers: entry.decorLayers, updatedAt: Date.now() };
          if (!(await writeBook(updated))) return null;
          set((draft) => {
            const index = draft.books.findIndex((candidate) => candidate.id === book.id);
            if (index >= 0) draft.books[index] = updated;
          });
          removeUndo();
          return entry.label;
        }
        if (entry.kind === 'import') {
          const { chapterOrder, chapters, blocksMap } = entry;
          const updated = { ...book, chapterOrder, chapters, meta: entry.meta, updatedAt: Date.now(),
            style: { ...book.style, headerFooter: { ...book.style.headerFooter, headerEven: entry.headerEven } } };
          const rows = chapterOrder.map((chapterId) => blockRow(book.id, chapterId, blocksMap[chapterId] ?? []));
          if (!(await writeBook(updated, { rows, replaceChapters: true }))) return null;
          set((draft) => {
            const index = draft.books.findIndex((candidate) => candidate.id === book.id);
            if (index >= 0) draft.books[index] = updated;
            if (draft.activeBookId === book.id) {
              draft.blocksMap = blocksMap;
              draft.activeChapterId = chapterOrder[0] ?? '';
            }
          });
          removeUndo();
          return entry.label;
        }
        const chapters = { ...book.chapters };
        const chapterOrder = [...book.chapterOrder];
        if (entry.kind === 'chapter') {
          chapterOrder.splice(Math.min(entry.index, chapterOrder.length), 0, entry.chapter.id);
          chapters[entry.chapter.id] = entry.chapter;
        }
        const snapshots = entry.kind === 'chapter'
          ? [{ chapterId: entry.chapter.id, blocks: entry.blocks }]
          : entry.kind === 'multi' ? entry.entries : [entry];
        const rows: ChapterBlocksRow[] = [];
        for (const snapshot of snapshots) {
          const chapter = chapters[snapshot.chapterId];
          if (!chapter) return null;
          chapters[chapter.id] = { ...chapter, wordCount: countBodyWords(snapshot.blocks) };
          rows.push(blockRow(book.id, chapter.id, snapshot.blocks));
        }
        const updated = { ...book, chapterOrder, chapters, updatedAt: Date.now() };
        if (!(await writeBook(updated, { rows }))) return null;
        set((draft) => {
          const target = draft.books.find((candidate) => candidate.id === book.id);
          if (target) Object.assign(target, { chapterOrder, chapters, updatedAt: updated.updatedAt });
          if (draft.activeBookId !== book.id) return;
          for (const row of rows) draft.blocksMap[row.chapterId] = row.blocks;
        });
        removeUndo();
        return entry.label;
      },

      fixBookPunctuation: async () => {
        const state = get();
        const book = state.books.find((item) => item.id === state.activeBookId);
        if (!book) return 0;
        const updatedAt = Date.now();
        const rows: ChapterBlocksRow[] = [];
        let changed = 0;
        for (const chapterId of book.chapterOrder) {
          const original = state.blocksMap[chapterId] ?? [];
          const blocks = original.map(fixPunctuationFormatting);
          const count = blocks.filter((block, index) => block !== original[index]).length;
          if (count === 0) continue;
          changed += count;
          rows.push({ key: `${book.id}::${chapterId}`, projectId: book.id, chapterId, blocks, updatedAt });
        }
        if (!rows.length) return 0;
        const chapters = { ...book.chapters };
        for (const row of rows) {
          chapters[row.chapterId] = { ...chapters[row.chapterId], wordCount: countBodyWords(row.blocks) };
        }
        if (!(await writeBook({ ...book, chapters, updatedAt }, { rows }))) {
          throw new Error(get().saveError);
        }
        pushUndo({
          kind: 'multi',
          bookId: book.id,
          entries: rows.map((row) => ({
            chapterId: row.chapterId,
            blocks: state.blocksMap[row.chapterId] ?? [],
          })),
          label: `批量修复 ${changed} 处标点`,
        });
        set((draft) => {
          const target = draft.books.find((item) => item.id === book.id);
          if (!target) return;
          target.updatedAt = updatedAt;
          for (const row of rows) {
            if (target.chapters[row.chapterId]) {
              target.chapters[row.chapterId].wordCount = chapters[row.chapterId].wordCount;
            }
            if (draft.activeBookId === book.id) draft.blocksMap[row.chapterId] = row.blocks;
          }
        });
        return changed;
      },

      importChapters: async (imported, replaceExisting) => {
        const s = get();
        const book = s.books.find((b) => b.id === s.activeBookId);
        if (!book || imported.length === 0) return;

        const now = Date.now();
        const newOrder = replaceExisting ? [] : [...book.chapterOrder];
        const newChapters: Record<string, ChapterMeta> = replaceExisting ? {} : { ...book.chapters };
        const newBlocksMap: Record<string, ContentBlock[]> = replaceExisting ? {} : { ...s.blocksMap };

        const rows: ChapterBlocksRow[] = [];
        const importId = crypto.randomUUID?.() ?? `${now}-${Math.random().toString(36).slice(2)}`;
        for (let i = 0; i < imported.length; i++) {
          const item = imported[i];
          const chId = `ch-${importId}-${i}`;
          newOrder.push(chId);
          newChapters[chId] = {
            id: chId,
            kind: 'chapter',
            number: formatChineseChapterNum(newOrder.length),
            title: item.title,
            author: item.author,
            useChapterByline: !!item.author && (!replaceExisting || item.author !== item.workAuthor),
            tags: [],
            wordCount: item.wordCount,
          };
          const blocks = item.blocks.map((block, index) => ({ ...block, id: `${chId}-${index}` }));
          newBlocksMap[chId] = blocks;
          rows.push({
            key: `${book.id}::${chId}`,
            projectId: book.id,
            chapterId: chId,
            blocks,
            updatedAt: now,
          });
        }

        const meta = { ...book.meta };
        if (replaceExisting) {
          if (imported[0].workTitle) meta.title = imported[0].workTitle;
          if (imported[0].workAuthor) meta.author = imported[0].workAuthor;
        }
        const header = book.style.headerFooter;
        const style = header.headerEven === book.meta.title
          ? { ...book.style, headerFooter: { ...header, headerEven: meta.title } } : book.style;
        const updated = { ...book, meta, style, chapterOrder: newOrder, chapters: newChapters, updatedAt: now };
        if (!(await writeBook(updated, { rows, replaceChapters: replaceExisting }))) {
          throw new Error(get().saveError);
        }
        pushUndo({
          kind: 'import', bookId: book.id, chapterOrder: book.chapterOrder, meta: book.meta, headerEven: header.headerEven,
          chapters: book.chapters, blocksMap: s.blocksMap,
          label: replaceExisting ? '替换全书稿件' : '导入稿件',
        });
        set((d) => {
          const b = d.books.find((x) => x.id === book.id);
          if (b) {
            b.meta = meta;
            b.style = style;
            b.chapterOrder = newOrder;
            b.chapters = newChapters;
            b.updatedAt = now;
          }
          if (d.activeBookId === book.id) {
            d.blocksMap = newBlocksMap;
            d.activeChapterId = newOrder[0] ?? '';
          }
        });
      },

      updateStyle: (updater) => {
        pushStyleUndo('调整版式参数');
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
        pushStyleUndo('调整文字角色');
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
        pushStyleUndo('调整装饰图层');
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
        pushStyleUndo(`添加装饰「${layer.name}」`);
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
        pushStyleUndo('删除装饰图层');
        set((d) => {
          const b = d.books.find((x) => x.id === d.activeBookId);
          if (b) {
            b.decorLayers = b.decorLayers.filter((l) => l.id !== layerId);
            b.updatedAt = Date.now();
          }
        });
        persistActiveBook();
        // 图层删掉后，对应的图片素材如果没有别处引用就一起回收，避免配额被历史图片吃满
        void get()
          .cleanupOrphanAssets()
          .catch(() => 0);
      },

      duplicateDecorLayer: (layerId) => {
        pushStyleUndo('复制装饰图层');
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
        setSaveState('saving');
        try {
          await db.templates.put(tpl);
          setSaveState('saved');
        } catch (err) {
          setSaveState('error', describeDbError(err));
          return;
        }
        set((d) => {
          d.templates.push(tpl);
        });
      },

      toggleTemplateFavorite: async (tplId) => {
        const template = get().templates.find((item) => item.id === tplId);
        if (!template) return;
        const favorite = !template.favorite;
        try {
          await db.templates.put({ ...template, favorite });
          set((draft) => {
            const entry = draft.templates.find((item) => item.id === tplId);
            if (entry) entry.favorite = favorite;
          });
        } catch (err) {
          setSaveState('error', describeDbError(err));
        }
      },

      importTemplate: async (tpl) => {
        const safeTemplate = sanitizeTemplate(tpl);
        if (!safeTemplate) throw new Error('模板数据不完整，无法导入');
        setSaveState('saving');
        try {
          await db.templates.put(structuredClone(safeTemplate));
          setSaveState('saved');
        } catch (err) {
          setSaveState('error', describeDbError(err));
          throw err;
        }
        set((d) => {
          d.templates.push(safeTemplate);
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
        // 模板可能来自别人分享的文件：套用前再归一一次，颜色、id、数值都收敛到安全范围
        const normalized = sanitizeStyle(merged.style);
        const { sanitizedStyle, missing } = detectMissingFonts(normalized, available);

        pushUndo({ kind: 'style', bookId: book.id, style: book.style, decorLayers: book.decorLayers, label: '套用模板' });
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

      addLocalFont: async (font, bytes) => {
        const descriptor = sanitizeFontDescriptor(font);
        if (!descriptor) return;
        if (bytes) {
          setSaveState('saving');
          try {
            await db.assets.put({
              id: descriptor.id,
              name: descriptor.displayName,
              mimeType: 'font/ttf',
              kind: 'font',
              blob: new Blob([bytes], { type: 'font/ttf' }),
              meta: JSON.stringify(descriptor),
              createdAt: Date.now(),
            });
            setSaveState('saved');
          } catch (err) {
            setSaveState('error', describeDbError(err));
            throw err;
          }
        }
        set((d) => {
          if (!d.customFonts.some((item) => item.id === descriptor.id)) d.customFonts.push(descriptor);
        });
      },

      loadLocalFonts: async () => {
        try {
          const rows = await db.assets.where('kind').equals('font').toArray();
          const out: Array<{ descriptor: FontDescriptor; bytes: ArrayBuffer }> = [];
          for (const row of rows) {
            const descriptor = fontDescriptorFromRow(row);
            if (!descriptor) continue;
            const bytes = await row.blob.arrayBuffer();
            try {
              out.push({ descriptor: { ...descriptor, cssClass: descriptor.id, typstFamily: readFontFamily(bytes) }, bytes });
            } catch {
              // Legacy uploads may contain files that cannot be loaded by Typst.
            }
          }
          set((draft) => { draft.customFonts = out.map(({ descriptor }) => descriptor); });
          return out;
        } catch {
          return [];
        }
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

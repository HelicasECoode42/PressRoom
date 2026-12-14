import { useState } from 'react';
import { Archive, ArchiveRestore, BookOpen, Download, Plus, Trash2, Upload, Users, X } from 'lucide-react';
import { usePressStore } from '../app/usePressStore';
import { ConfirmDialog } from './ConfirmDialog';
import { ModalShell } from './ModalShell';

interface Props {
  open: boolean;
  onClose: () => void;
  onBackup: () => Promise<void>;
  onRestore: (file: File) => Promise<void>;
}

export function BookshelfDrawer({ open, onClose, onBackup, onRestore }: Props) {
  const {
    books,
    trashedBooks,
    activeBookId,
    selectBook,
    createNewBook,
    deleteBook,
    restoreBook,
    purgeBook,
  } = usePressStore();
  const [newTitle, setNewTitle] = useState('');
  const [isAnthology, setIsAnthology] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [pendingPurge, setPendingPurge] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<File | null>(null);
  const [purgeTyped, setPurgeTyped] = useState('');
  const [showTrash, setShowTrash] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  const pendingDeleteBook = books.find((b) => b.id === pendingDelete) ?? null;
  const pendingPurgeBook = trashedBooks.find((b) => b.id === pendingPurge) ?? null;

  const handleCreate = async () => {
    const title = newTitle.trim() || (isAnthology ? '未命名合志' : '未命名个人志');
    await createNewBook(title, isAnthology);
    setNewTitle('');
    onClose();
  };

  const handleDelete = async (bookId: string) => {
    const ok = await deleteBook(bookId);
    setPendingDelete(null);
    if (!ok) {
      setNotice('最后一本书不能删除；请先新建一本再删。若刚才保存失败，请查看顶栏提示。');
    } else {
      setNotice('已移入回收站，可在书架底部恢复。');
    }
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy('正在读取备份…');
    setNotice('');
    try {
      await onRestore(file);
      setNotice('备份已恢复。');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '恢复失败');
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <ModalShell
        open={open}
        onClose={onClose}
        ariaLabel="本地书架"
        variant="drawer-left"
        backdropClassName="bg-black/25 backdrop-blur-[1px]"
        panelClassName="w-80 max-w-[85vw] bg-white border-r border-stone-200 h-full flex flex-col p-4 shadow-xl"
      >
        <div className="flex items-center justify-between pb-3 border-b border-stone-200">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <BookOpen className="w-4 h-4" />
            <span>本地书架（{books.length} 本）</span>
          </div>
          <button onClick={onClose} aria-label="关闭书架" className="p-1 rounded hover:bg-stone-100 text-stone-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 新建书籍 / 合志 */}
        <div className="mt-3 p-3 rounded-lg bg-stone-50 border border-stone-200 space-y-2.5 text-xs">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="输入新书名..."
            className="w-full px-2.5 py-1.5 rounded border border-stone-300 bg-white focus:outline-none focus:border-stone-800"
          />
          <label className="flex items-center justify-between cursor-pointer text-stone-600">
            <span className="flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              多作者合志模式（每篇独立署名）
            </span>
            <input
              type="checkbox"
              checked={isAnthology}
              onChange={(e) => setIsAnthology(e.target.checked)}
              className="accent-stone-900"
            />
          </label>
          <button
            onClick={handleCreate}
            className="w-full py-1.5 rounded-md bg-stone-900 text-white font-medium hover:bg-stone-800 flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            新建本地书籍
          </button>
        </div>

        {/* 书架列表 */}
        <div className="mt-4 flex-1 overflow-y-auto space-y-2 text-xs">
          {books.map((b) => {
            const active = b.id === activeBookId;
            return (
              <div
                key={b.id}
                className={`p-2.5 rounded-lg border transition flex items-start justify-between gap-2 ${
                  active
                    ? 'border-stone-900 bg-stone-50'
                    : 'border-stone-200 hover:border-stone-400 bg-white'
                }`}
              >
                <button
                  onClick={() => {
                    void selectBook(b.id);
                    onClose();
                  }}
                  className="flex-1 text-left min-w-0"
                >
                  <div className="font-medium text-stone-900 truncate flex items-center gap-1.5">
                    <span>{b.meta.title}</span>
                    {b.isAnthology && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-100 text-violet-700">合志</span>
                    )}
                  </div>
                  <div className="text-stone-500 mt-0.5">
                    {b.chapterOrder.length} 篇 · {b.meta.author}
                  </div>
                </button>
                {books.length > 1 && (
                  <button
                    onClick={() => setPendingDelete(b.id)}
                    title="移入回收站"
                    className="p-1 text-stone-400 hover:text-red-600 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}

          {/* 回收站 */}
          <div className="pt-2">
            <button
              onClick={() => setShowTrash((v) => !v)}
              className="w-full flex items-center justify-between px-1 py-1 text-stone-500 hover:text-stone-800"
            >
              <span className="flex items-center gap-1.5">
                <Archive className="w-3.5 h-3.5" />
                回收站（{trashedBooks.length}）
              </span>
              <span>{showTrash ? '收起' : '展开'}</span>
            </button>
            {showTrash && (
              <div className="mt-1.5 space-y-1.5">
                {trashedBooks.length === 0 && (
                  <div className="px-2 py-1.5 text-stone-400">回收站是空的。删除的书会先放到这里。</div>
                )}
                {trashedBooks.map((b) => (
                  <div
                    key={b.id}
                    className="px-2 py-1.5 rounded border border-stone-200 bg-stone-50 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-stone-700">{b.meta.title}</div>
                      <div className="text-[10px] text-stone-400">
                        {b.chapterOrder.length} 篇 · 删除于{' '}
                        {b.trashedAt ? new Date(b.trashedAt).toLocaleDateString('zh-CN') : '未知'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => void restoreBook(b.id)}
                        title="恢复"
                        className="p-1 text-stone-500 hover:text-stone-900 rounded"
                      >
                        <ArchiveRestore className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          setPendingPurge(b.id);
                          setPurgeTyped('');
                        }}
                        title="彻底删除"
                        className="p-1 text-stone-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 工程备份 */}
        <div className="pt-3 mt-2 border-t border-stone-200 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2 text-stone-500 text-[11px]">
            <span>工程备份（含书稿、章节、模板与素材）</span>
            {(() => {
              let lastAt = 0;
              try { lastAt = Number(localStorage.getItem('pressroom_last_backup_at') || 0); } catch { /* ignore */ }
              const days = lastAt > 0 ? Math.floor((Date.now() - lastAt) / 86_400_000) : null;
              if (days === null || days >= 7) {
                return (
                  <span className="shrink-0 rounded-full bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[10px]">
                    {days === null ? '尚未备份' : `${days} 天未备份`}
                  </span>
                );
              }
              return <span className="shrink-0 text-[10px] text-emerald-700">{days === 0 ? '今日已备份' : `${days} 天前备份`}</span>;
            })()}
          </div>
          <div className="flex gap-1.5">
            <button
              onClick={() => void onBackup()}
              className="flex-1 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-50 flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              导出备份
            </button>
            <label className="flex-1 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-50 flex items-center justify-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              从备份恢复
              <input
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) setPendingRestore(file);
                }}
              />
            </label>
          </div>
          {busy && <div className="text-stone-500">{busy}</div>}
          {notice && <div className="text-stone-600 leading-relaxed">{notice}</div>}
        </div>

        <div className="pt-2 border-t border-stone-200 text-[11px] text-stone-500 mt-2">
          所有书稿均保存在本机浏览器 IndexedDB，绝不上传云端。清理浏览器数据前请先导出备份。
        </div>
      </ModalShell>

      <ConfirmDialog
        open={!!pendingRestore}
        title="恢复这份工程备份？"
        message="恢复成功后，此浏览器的书架、回收站、模板和素材会替换为备份中的内容。"
        confirmLabel="恢复并替换"
        danger
        onCancel={() => setPendingRestore(null)}
        onConfirm={() => {
          const file = pendingRestore;
          setPendingRestore(null);
          if (file) void handleRestoreFile(file);
        }}
      />
      <ConfirmDialog
        open={!!pendingDeleteBook}
        title={`把《${pendingDeleteBook?.meta.title ?? ''}》移入回收站？`}
        message="书稿会从书架移除，但不会被立刻销毁；可以在书架底部「回收站」恢复。"
        confirmLabel="移入回收站"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => pendingDelete && void handleDelete(pendingDelete)}
      />

      <ConfirmDialog
        open={!!pendingPurgeBook}
        title="彻底删除这本书？"
        message={`《${pendingPurgeBook?.meta.title ?? ''}》的全部章节、正文与装饰引用会被永久删除，无法恢复。`}
        confirmLabel="永久删除"
        danger
        requireText={pendingPurgeBook?.meta.title ?? ''}
        typedText={purgeTyped}
        onTypedTextChange={setPurgeTyped}
        onCancel={() => {
          setPendingPurge(null);
          setPurgeTyped('');
        }}
        onConfirm={() => {
          if (pendingPurge) void purgeBook(pendingPurge);
          setPendingPurge(null);
          setPurgeTyped('');
        }}
      />
    </>
  );
}

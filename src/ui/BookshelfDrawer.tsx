import { useState } from 'react';
import { BookOpen, Plus, Trash2, Users, X } from 'lucide-react';
import { usePressStore } from '../app/usePressStore';

interface Props {
  open: boolean;
  onClose: () => void;
}

export function BookshelfDrawer({ open, onClose }: Props) {
  const { books, activeBookId, selectBook, createNewBook, deleteBook } = usePressStore();
  const [newTitle, setNewTitle] = useState('');
  const [isAnthology, setIsAnthology] = useState(false);

  if (!open) return null;

  const handleCreate = async () => {
    const title = newTitle.trim() || (isAnthology ? '未命名合志' : '未命名个人志');
    await createNewBook(title, isAnthology);
    setNewTitle('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="fixed inset-0 bg-black/25 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-80 max-w-[85vw] bg-white border-r border-stone-200 h-full flex flex-col p-4 shadow-xl">
        <div className="flex items-center justify-between pb-3 border-b border-stone-200">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <BookOpen className="w-4 h-4" />
            <span>本地书架（{books.length} 本）</span>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-stone-100 text-stone-500">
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
                    onClick={() => void deleteBook(b.id)}
                    title="删除本书"
                    className="p-1 text-stone-400 hover:text-red-600 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="pt-3 border-t border-stone-200 text-[11px] text-stone-500">
          所有书稿均保存在本机浏览器 IndexedDB，绝不上传云端。
        </div>
      </div>
    </div>
  );
}

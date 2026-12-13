import type { BookProject } from '../core/schema/types';
import { db, type ChapterBlocksRow, type ProjectRow } from './db';

export function createProjectWriter() {
  const revisions = new Map<string, string | undefined>();
  let queue: Promise<unknown> = Promise.resolve();

  function remember(projects: ProjectRow[]) {
    for (const project of projects) revisions.set(project.id, project.storageRevision);
  }

  function write(book: BookProject, options: {
    rows?: ChapterBlocksRow[];
    removeChapterId?: string;
    replaceChapters?: boolean;
    create?: boolean;
    purge?: boolean;
  } = {}) {
    const job = queue.then(async () => {
      const revision = crypto.randomUUID();
      await db.transaction('rw', db.projects, db.chapterBlocks, async () => {
        const saved = await db.projects.get(book.id);
        const current = options.create
          ? !saved
          : saved && revisions.has(book.id) && saved.storageRevision === revisions.get(book.id);
        if (!current) {
          throw new Error('另一个标签页已修改这本书。当前改动保留在页面中，可先导出工程备份。');
        }
        if (options.purge && !saved?.trashedAt) throw new Error('只能彻底删除回收站中的书稿');
        if (options.purge || options.replaceChapters) {
          await db.chapterBlocks.where('projectId').equals(book.id).delete();
        }
        if (options.removeChapterId) await db.chapterBlocks.delete(`${book.id}::${options.removeChapterId}`);
        if (options.rows?.length) await db.chapterBlocks.bulkPut(options.rows);
        if (options.purge) await db.projects.delete(book.id);
        else await db.projects.put({ ...book, storageRevision: revision });
      });
      if (options.purge) revisions.delete(book.id);
      else revisions.set(book.id, revision);
    });
    queue = job.catch(() => undefined);
    return job;
  }

  return { remember, write };
}

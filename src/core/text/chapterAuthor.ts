import type { BookProject, ChapterMeta } from '../schema/types';

export function chapterAuthor(book: Pick<BookProject, 'isAnthology' | 'meta'>, chapter: ChapterMeta): string {
  if (!book.isAnthology && book.meta.hidePersonalByline) return '';
  return (book.isAnthology || chapter.useChapterByline ? chapter.author : book.meta.author)?.trim() ?? '';
}

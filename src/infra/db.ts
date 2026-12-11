import Dexie, { type Table } from 'dexie';
import type { BookProject, ContentBlock, TemplateRecord } from '../core/schema/types';

export interface ChapterBlocksRow {
  key: string; // `${projectId}::${chapterId}`
  projectId: string;
  chapterId: string;
  blocks: ContentBlock[];
  updatedAt: number;
}

export interface AssetRow {
  id: string;
  name: string;
  mimeType: string;
  kind: 'image' | 'font' | 'cover';
  blob: Blob;
  width?: number;
  height?: number;
  createdAt: number;
}

class PressRoomDB extends Dexie {
  projects!: Table<BookProject, string>;
  chapterBlocks!: Table<ChapterBlocksRow, string>;
  assets!: Table<AssetRow, string>;
  templates!: Table<TemplateRecord, string>;

  constructor() {
    super('PressRoomDB');
    this.version(1).stores({
      projects: 'id, updatedAt',
      chapterBlocks: 'key, projectId, chapterId',
      assets: 'id, kind, createdAt',
      templates: 'id, source, favorite, updatedAt',
    });
  }
}

export const db = new PressRoomDB();

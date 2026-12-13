import Dexie, { type Table } from 'dexie';
import type { BookProject, ContentBlock, TemplateRecord } from '../core/schema/types';

export type ProjectRow = BookProject & { storageRevision?: string };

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
  /** 非图片素材（如本地字体）的附加元数据 JSON */
  meta?: string;
  width?: number;
  height?: number;
  createdAt: number;
}

class PressRoomDB extends Dexie {
  projects!: Table<ProjectRow, string>;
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
    // v2：结构不变，只是把旧记录标记为需要重新归一（真正的清洗在读路径上做，
    // 这样即使历史数据缺字段也不会让 upgrade 事务整库失败）。
    this.version(2)
      .stores({
        projects: 'id, updatedAt, trashedAt',
        chapterBlocks: 'key, projectId, chapterId',
        assets: 'id, kind, createdAt',
        templates: 'id, source, favorite, updatedAt',
      })
      .upgrade(async (tx) => {
        await tx
          .table<BookProject>('projects')
          .toCollection()
          .modify((project) => {
            if (typeof project.schemaVersion !== 'number') project.schemaVersion = 2;
          });
      });
  }
}

export const db = new PressRoomDB();

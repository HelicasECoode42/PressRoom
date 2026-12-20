import type { BookProject, ColophonConfig, ColophonRow, ContentBlock } from '../schema/types';

export const DEFAULT_COLOPHON_LABELS = [
  '原作',
  '配对',
  '作者',
  '封绘',
  '封设',
  '插图',
  '校对',
  '排版',
] as const;

export const DEFAULT_COLOPHON_NOTICE =
  '仅作同好交流使用，禁止一切未经授权的转载、翻印与商业用途。';

/** 从全书所有插图块中提取去重后的画师署名（与插图块单一数据源联动，避免重复填写或冲突） */
export function extractIllustratorsFromBlocks(
  blocksMap: Record<string, ContentBlock[]>,
): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const blocks of Object.values(blocksMap)) {
    for (const blk of blocks) {
      if (blk.type !== 'image') continue;
      const artist = blk.artist?.trim();
      if (!artist) continue;
      const normalized = artist.replace(/^插图\s*\/\s*/, '').trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      list.push(normalized);
    }
  }
  return list;
}

/** 生成默认刊本信息 / Staff 配置（自动预填全书作者与本书已登记的插图画师） */
export function createDefaultColophon(
  book: BookProject,
  blocksMap: Record<string, ContentBlock[]>,
): ColophonConfig {
  const illustrators = extractIllustratorsFromBlocks(blocksMap);
  const rows: ColophonRow[] = DEFAULT_COLOPHON_LABELS.map((label) => {
    if (label === '作者') return { label, value: book.meta.author || '' };
    if (label === '插图') return { label, value: illustrators.join(' / ') };
    return { label, value: '' };
  });
  return {
    enabled: false,
    placement: 'toc-verso',
    layout: 'minimal',
    heading: '刊本信息',
    subtitle: 'STAFF',
    rows,
    notice: DEFAULT_COLOPHON_NOTICE,
  };
}

/** 仅返回填写了内容的有效 Staff 行（留空行在预览与 PDF 中自动隐藏） */
export function getVisibleColophonRows(colophon?: ColophonConfig): ColophonRow[] {
  if (!colophon) return [];
  return colophon.rows
    .map((r) => ({ label: r.label.trim(), value: r.value.trim() }))
    .filter((r) => r.label.length > 0 && r.value.length > 0);
}

/** 统一判定 Staff 页是否直接取代「目录背面留白页」（预览 / 分页 / PDF / 弹窗共用） */
export function colophonUsesTocVerso(
  toc: BookProject['style']['toc'],
  colophon: ColophonConfig | undefined,
  isFold: boolean,
): boolean {
  return (
    !isFold &&
    colophon?.enabled === true &&
    colophon.placement === 'toc-verso' &&
    toc.enabled &&
    toc.versoBlank
  );
}

/** 返回 Staff 页当前实际放置位置的简短中文标签 */
export function describeColophonPlacement(
  toc: BookProject['style']['toc'],
  colophon: ColophonConfig | undefined,
  isFold: boolean,
): string {
  if (!colophon?.enabled) return '未启用';
  if (colophon.placement === 'back-matter') return '书末版权页';
  return colophonUsesTocVerso(toc, colophon, isFold) ? '目录背面' : '正文前页';
}

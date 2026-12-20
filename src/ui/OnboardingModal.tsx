import { useEffect, useState } from 'react';
import { BookOpen, Download, FileUp, ImagePlus, MousePointerClick, SlidersHorizontal, X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenImport: () => void;
}

interface TourStep {
  icon: typeof FileUp;
  tourKey: string;
  badge: string;
  title: string;
  desc: string;
  tip: string;
}

const STEPS: TourStep[] = [
  {
    icon: FileUp,
    tourKey: 'import',
    badge: '第 1 / 7 步 · 顶栏「导入稿件」',
    title: '导入文稿，或一键直导 AO3 官方文件',
    desc: '支持 .md / .txt / .docx 及直接粘贴；AO3 作品在原网页点右上角「Download → HTML 或 EPUB」拖进来即可免登录直导（锁文同样支持），自动保留标签档案框、Summary、Notes 与场景空行。',
    tip: '导入 AO3 后点击顶栏「AO3」即可切到纯素档案风；若不需要标签框，切「改文字」悬停右上角点「× 删除」。',
  },
  {
    icon: BookOpen,
    tourKey: 'outline',
    badge: '第 2 / 7 步 · 左上角「书架 / 目录 / 检查」',
    title: '左侧统一管理书前页、封面入口、章节与印前检查',
    desc: '「目录」顶部的「书前页」集中管理扉页 / 书名标题页（点铅笔改主副标题与留白）、目录页与刊本信息 / Staff 页：勾选即启用、点击即跳转，开了刊本会自动占目录背面，没开或移至书末时可留白；下方紧跟「封面裁切 & 三视图」与章节列表，「检查」定位标点与装订报错。',
    tip: '所有书稿与图片实时保存在本机浏览器 IndexedDB；「书架」可随时导出整库 .zip 备份。',
  },
  {
    icon: MousePointerClick,
    tourKey: 'modes',
    badge: '第 3 / 7 步 · 画布上方四档编辑模式',
    title: '一句话记住分工：「改文字」管内容，「调装饰」管画面',
    desc: '改文字＝增删段落、转场、AO3 档案块与插入插图；调间距＝直接上下拉动段距和转场空行；调装饰＝自由拖放水印/背景图，以及拖拽缩放插图宽度。所有操作均可 Ctrl/Cmd+Z 撤销。',
    tip: '双栏模式下，章首 AO3 标签框、Summary 与 Notes 会自动全宽置顶，正文再分双栏。',
  },
  {
    icon: ImagePlus,
    tourKey: 'modes',
    badge: '第 4 / 7 步 · 轻小说独立插图页与文内插图',
    title: '三步插好一页轻小说插图（支持可选 @画师署名）',
    desc: '① 切到「改文字」，悬停任意一段点右下角「+ 此段后插图」（或左侧目录点「插入插图页」）；② 勾选「轻小说独立插图页」可独占一页无眉脚，画师署名留空即隐藏；③ 切到「调装饰」拖右下角蓝点直接缩放宽度。',
    tip: '插图原图随正文分页流动并直出高分辨率 PDF；删除或替换时自动清理浏览器冗余图库。',
  },
  {
    icon: SlidersHorizontal,
    tourKey: 'inspector',
    badge: '第 5 / 7 步 · 右侧版心、眉脚转场与文字角色',
    title: '调字体、页眉页脚、转场空行、装订规格与无料折页',
    desc: '「版心」可选装订方式、纸张克重与 N 折页（A4 对折 / 风琴折 / 包心三折）；「眉脚转场」专注管理左/右页眉、页码与场景转场样式；「文字角色」可独立调整正文与引文/AO3档案字体。',
    tip: '扉页、目录与刊本信息已统一收口到左侧「目录 → 书前页」，双页预览严格按 [封二 | P1]、[P2 | P3] 的真实书本奇偶页顺序展示。',
  },
  {
    icon: ImagePlus,
    tourKey: 'cover',
    badge: '第 6 / 7 步 · 「封面裁切 & 成书三视图预览」',
    title: '导入画师封面图，一站核对裁切线、三视图与立体成书',
    desc: '可从左侧「目录 → 封面裁切 & 三视图」或右侧「版心 → 送印规格卡底部」打开。弹窗内已合并「封底 · 书脊 · 封面」正/侧/反三视图、立体成书效果与 3mm 出血 / 书脊折痕裁切线，支持一键导出高清 PNG。',
    tip: '专注帮同人作者和画师核对送印裁切；N 折页模式下自动隐藏。',
  },
  {
    icon: Download,
    tourKey: 'export',
    badge: '第 7 / 7 步 · 右上角「PDF 校样与导出」',
    title: '预览与导出 1:1 对齐，同源中文字体离线缓存',
    desc: '首次导出自动从同源缓存思源宋体 SC 与日系汉字补全字库（「凪 / 咲 / 榊」等字不再跳黑体），后续秒出；也支持挂载本地 .ttf/.otf 字体或导出 .typ 源码包。',
    tip: '以后随时可点击顶栏「引导」按钮重新逐项查看。',
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function OnboardingModal({ open, onClose, onOpenImport }: Props) {
  const [step, setStep] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);

  const cur = STEPS[step];

  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${cur.tourKey}"]`);
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        setTargetRect(null);
        return;
      }
      setTargetRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, cur.tourKey]);

  if (!open) return null;

  const Icon = cur.icon;
  const isLast = step === STEPS.length - 1;

  const finish = () => {
    try {
      localStorage.setItem('pressroom_onboarding_done', '1');
    } catch {
      // ignore storage errors
    }
    setStep(0);
    onClose();
  };

  // 计算弹窗定位：紧贴高亮按钮下方/上方或左侧，始终不超出屏幕
  const cardStyle: React.CSSProperties = (() => {
    if (!targetRect) {
      return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
    }
    const cardW = Math.min(440, window.innerWidth - 32);
    const cardH = 270;
    const pad = 14;
    // 如果目标很高（例如整个右侧栏），放到目标左侧
    if (targetRect.height > window.innerHeight * 0.5 && targetRect.left > cardW + pad * 2) {
      return {
        top: Math.max(pad, Math.min(window.innerHeight - cardH - pad, targetRect.top + 48)),
        left: targetRect.left - cardW - pad,
        width: cardW,
      };
    }
    const preferBelow = targetRect.top + targetRect.height + pad + cardH < window.innerHeight;
    const top = preferBelow
      ? targetRect.top + targetRect.height + pad
      : Math.max(pad, targetRect.top - cardH - pad);
    const left = Math.max(
      pad,
      Math.min(window.innerWidth - cardW - pad, targetRect.left + targetRect.width / 2 - cardW / 2),
    );
    return { top, left, width: cardW };
  })();

  return (
    <div className="fixed inset-0 z-50">
      {/* 点击遮罩关闭 */}
      <div
        className={`fixed inset-0 ${targetRect ? 'bg-transparent' : 'bg-black/40 backdrop-blur-[1px]'}`}
        onClick={finish}
      />

      {/* 聚光灯高亮框：精准圈出当前步骤对应的实际按钮 */}
      {targetRect && (
        <div
          aria-hidden="true"
          className="fixed pointer-events-none rounded-lg ring-2 ring-amber-400 transition-all duration-200"
          style={{
            top: targetRect.top - 4,
            left: targetRect.left - 4,
            width: targetRect.width + 8,
            height: targetRect.height + 8,
            boxShadow: '0 0 0 9999px rgba(15, 14, 12, 0.48)',
          }}
        />
      )}

      {/* 引导卡片 */}
      <div
        style={cardStyle}
        className="fixed z-10 w-[min(92vw,440px)] bg-white rounded-xl border border-stone-200 shadow-2xl overflow-hidden transition-all duration-200"
      >
        <div className="px-5 pt-4 pb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-stone-900 text-white flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-amber-700">{cur.badge}</div>
              <h2 className="text-sm font-semibold text-stone-900 mt-0.5">{cur.title}</h2>
            </div>
          </div>
          <button onClick={finish} aria-label="关闭引导" className="p-1 rounded hover:bg-stone-100 text-stone-400 hover:text-stone-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pb-4 space-y-2.5 text-xs leading-relaxed">
          <p className="text-stone-700">{cur.desc}</p>
          <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 text-stone-600">
            <span className="font-medium text-stone-900">小贴士：</span>
            {cur.tip}
          </div>
        </div>

        <div className="px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            {STEPS.map((_, i) => (
              <button
                key={i}
                aria-label={`第 ${i + 1} 步`}
                onClick={() => setStep(i)}
                className={`h-1.5 rounded-full transition-all ${
                  i === step ? 'w-4 bg-stone-900' : 'w-1.5 bg-stone-300 hover:bg-stone-400'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 ? (
              <button
                onClick={() => setStep((s) => s - 1)}
                className="px-2.5 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100 text-stone-700"
              >
                上一步
              </button>
            ) : (
              <button onClick={finish} className="px-2.5 py-1.5 rounded-md text-stone-500 hover:text-stone-900">
                跳过
              </button>
            )}

            {isLast ? (
              <>
                <button
                  onClick={() => {
                    finish();
                    onOpenImport();
                  }}
                  className="px-2.5 py-1.5 rounded-md border border-stone-900 text-stone-900 hover:bg-stone-100 font-medium"
                >
                  立刻导入
                </button>
                <button
                  onClick={finish}
                  className="px-3 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
                >
                  开始排版
                </button>
              </>
            ) : (
              <button
                onClick={() => setStep((s) => s + 1)}
                className="px-3 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
              >
                下一步
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

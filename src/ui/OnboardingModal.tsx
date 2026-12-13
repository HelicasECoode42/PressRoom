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
    badge: '第 1 / 6 步 · 点击顶栏「导入稿件」',
    title: '导入 .md / .txt / .docx / AO3 .html & .epub',
    desc: '块级支持：# 章标题、## 01 小节、> 引用、--- 转场符；行内支持：**加粗**、*斜体*、==高亮==、~~删除线~~、[^1] 脚注。AO3 作品点官方 Download → HTML / EPUB 即可免登录本地直导，完整保留标签档案框、Summary 与 Notes。',
    tip: '所有文稿仅保存在本机浏览器 IndexedDB，绝不上传服务器；多本书数据按书独立存储互不串台。',
  },
  {
    icon: BookOpen,
    tourKey: 'outline',
    badge: '第 2 / 6 步 · 左上角「书架 / 目录 / 检查」',
    title: '左侧统一管理书稿结构、书名与印前检查',
    desc: '点击「目录」可在顶部直接修改书名与全书作者、拖动排序章节；切换到「印前检查」可一键定位标点问题、订口吃字与骑马钉页数报错。',
    tip: '合志制作可在顶栏切换「合志」，为每一章单独填写作者署名。',
  },
  {
    icon: MousePointerClick,
    tourKey: 'modes',
    badge: '第 3 / 6 步 · 画布上方四档编辑模式',
    title: '纯预览 / 改文字 / 调间距 / 调装饰彼此隔离',
    desc: '改文字时悬停任意段落可点「+ 此段后插图」插入轻小说独立插图页，悬停 AO3 标签框/Summary/Notes 或转场符可点「× 删除」；调装饰时装饰图与正文插图都可直接拖右下角缩放。所有操作均可用 Ctrl/Cmd+Z 撤销。',
    tip: '双栏模式下，章首 AO3 标签框、Summary 与 Notes 会自动全宽置顶，下方正文再分双栏。',
  },
  {
    icon: SlidersHorizontal,
    tourKey: 'inspector',
    badge: '第 4 / 6 步 · 右侧版心、文字角色与送印规格',
    title: '固定 3mm 出血、装订校验与无料折页',
    desc: '在「版心」可选无线胶装 / 锁线 / 裸脊 / 骑马钉与纸张克重，实时预估书脊厚度；骑马钉差页时可一键补齐末尾空白页。也可切换「N折页」做 A4 对折、等宽风琴折或包心三折页（97+100+100mm）。',
    tip: '在「文字角色」可独立调整 11 类文字的字体、字号、字重、颜色与对齐。',
  },
  {
    icon: ImagePlus,
    tourKey: 'cover',
    badge: '第 5 / 6 步 · 「封面裁切 & 成书三视图预览」',
    title: '导入画师封面图，核对裁切线与三视图',
    desc: '支持分面导入（封面/封底/书脊）或整张展开图，按当前内页预估书脊叠画 3mm 红色出血线与蓝色书脊折痕线，并生成「封底 · 书脊 · 封面」三视图与立体成书预览，支持一键导出 PNG。',
    tip: '不做复杂封面文字排版，专注帮同人作者和画师核对送印裁切。',
  },
  {
    icon: Download,
    tourKey: 'export',
    badge: '第 6 / 6 步 · 右上角「PDF 校样与导出」',
    title: '先看含出血 PDF 校样，再下载同一份送印文件',
    desc: '内置开源字体按需缓存，也支持挂载本地 .ttf/.otf；校样确认无误后直接下载送印 PDF 或 .typ 源码包。',
    tip: '以后随时可点击顶栏「引导」按钮重新逐项定位查看。',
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

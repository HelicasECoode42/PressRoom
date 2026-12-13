import { useState } from 'react';
import { BookOpen, FileUp, MousePointerClick, Sparkles, X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenImport: () => void;
}

const STEPS = [
  {
    icon: FileUp,
    badge: '第 1 步 · 导入稿件与支持的 Markdown 语法',
    title: '拖入 .md / .txt / .docx，或直接粘贴全文',
    desc: '块级支持：# 章标题（或「第X章」自动拆章）、## 01 小节标题、--- / *** / · · · 场景转场符、空行分段。行内支持：**加粗**、*斜体*、==高亮==、~~删除线~~、[^1] 脚注标记。其余语法（如表格、代码块、列表）将按纯文本保留。',
    tip: '可在左侧「目录」顶部修改书名与作者；合志可在顶栏切换「合志」为每章单独署名。所有文稿仅保存在本机浏览器。',
  },
  {
    icon: MousePointerClick,
    badge: '第 2 步 · 四档防误触模式',
    title: '改字、调间距、拖装饰彼此隔离，绝不误触',
    desc: '书页正上方有「纯预览 / 改文字 / 调间距 / 调装饰」四档切换：改文字时装饰自动锁定；调间距时直接在段落间或转场符上下拖动 60fps 调留白；调装饰时文字层完全穿透，水印在文字下方也能一抓就走。',
    tip: '支持用左右方向键 ← → 快速翻页，点击「单页放大」细看排印细节。',
  },
  {
    icon: BookOpen,
    badge: '第 3 步 · 固定出血与满格重排',
    title: '3mm 出血线固定不变，文字自动填满版心格子',
    desc: '右侧「版心」可调胶装/锁线/骑马钉订口与四边距；调小正文字号或删改段落时，文字自动填满版心，后一页内容立刻往前补充，目录页码也会实时重算。',
    tip: '在「文字角色」里可给章标题、小节号、正文、加粗词、脚注分别调字体、大小与对齐，正文字号与版心严格同步。',
  },
  {
    icon: Sparkles,
    badge: '第 4 步 · 装饰筛选、模板收藏与送印',
    title: '按页面类型筛选装饰，一键导出 PDF 与模板',
    desc: '导入本地 PNG/JPG/SVG 当水印或印章后，可按「章首页 / 目录页 / 正文左右页」筛选生效范围，左侧目录同步亮起彩色圆点提示；满意的版式可另存模板、点星收藏，或一键导出送印 PDF 与 .typ 源码包。',
    tip: '随时可以点击顶栏右上角的「引导」按钮重新查看本说明。',
  },
];

export function OnboardingModal({ open, onClose, onOpenImport }: Props) {
  const [step, setStep] = useState(0);

  if (!open) return null;

  const cur = STEPS[step];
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/35 backdrop-blur-[1px]" onClick={finish} />
      <div className="relative z-10 w-full max-w-lg bg-white rounded-xl border border-stone-200 shadow-2xl overflow-hidden">
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-stone-900 text-white flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-stone-500">{cur.badge}</div>
              <h2 className="text-base font-semibold text-stone-900 mt-0.5">{cur.title}</h2>
            </div>
          </div>
          <button onClick={finish} className="p-1 rounded hover:bg-stone-100 text-stone-400 hover:text-stone-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pb-5 space-y-3 text-xs leading-relaxed">
          <p className="text-stone-700">{cur.desc}</p>
          <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-stone-600">
            <span className="font-medium text-stone-900">小贴士：</span>
            {cur.tip}
          </div>
        </div>

        <div className="px-6 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            {STEPS.map((_, i) => (
              <button
                key={i}
                onClick={() => setStep(i)}
                className={`h-2 rounded-full transition-all ${
                  i === step ? 'w-5 bg-stone-900' : 'w-2 bg-stone-300 hover:bg-stone-400'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 ? (
              <button
                onClick={() => setStep((s) => s - 1)}
                className="px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100 text-stone-700"
              >
                上一步
              </button>
            ) : (
              <button
                onClick={finish}
                className="px-3 py-1.5 rounded-md text-stone-500 hover:text-stone-900"
              >
                跳过引导
              </button>
            )}

            {isLast ? (
              <>
                <button
                  onClick={() => {
                    finish();
                    onOpenImport();
                  }}
                  className="px-3 py-1.5 rounded-md border border-stone-900 text-stone-900 hover:bg-stone-100 font-medium"
                >
                  立刻导入稿件
                </button>
                <button
                  onClick={finish}
                  className="px-3.5 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
                >
                  开始排版
                </button>
              </>
            ) : (
              <button
                onClick={() => setStep((s) => s + 1)}
                className="px-3.5 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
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

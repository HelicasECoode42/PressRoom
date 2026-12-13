import { Component, type ErrorInfo, type ReactNode } from 'react';
import { usePressStore } from '../app/usePressStore';
import { exportProjectBackup } from '../infra/backup';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  backupStatus: string;
}

/**
 * 全局渲染错误边界：即使某个组件抛出未预期异常，也不让页面白屏锁死，
 * 始终保留“紧急导出工程备份”与“重新加载”通道，守住本地书稿安全。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, backupStatus: '' };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // 纯本地运行，不向第三方遥测上报用户数据
  }

  private handleEmergencyBackup = async () => {
    this.setState({ backupStatus: '正在打包工程备份…' });
    try {
      const current = usePressStore.getState();
      await exportProjectBackup(
        [...current.books, ...current.trashedBooks],
        current.activeBookId,
        current.blocksMap,
        current.templates,
        current.customFonts,
        current.pendingChapterRows(),
      );
      this.setState({ backupStatus: '工程备份已开始下载，请妥善保存 .zip 文件。' });
    } catch (err) {
      this.setState({
        backupStatus: `备份导出失败：${err instanceof Error ? err.message : '未知错误'}`,
      });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="min-h-screen bg-[#f4f3ef] text-stone-900 grid place-items-center p-6">
        <div className="max-w-lg w-full rounded-xl border border-stone-200 bg-white p-6 shadow-sm space-y-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold">界面遇到了意外错误</h1>
            <p className="text-sm text-stone-600">
              你的书稿仍保存在浏览器本地（IndexedDB）中。建议先导出一次工程备份，再刷新页面继续编辑。
            </p>
          </div>
          <pre className="rounded-lg bg-stone-50 border border-stone-200 p-3 text-xs text-red-700 overflow-x-auto whitespace-pre-wrap">
            {this.state.error.message || '未知渲染错误'}
          </pre>
          {this.state.backupStatus && (
            <p className="text-xs text-stone-700">{this.state.backupStatus}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void this.handleEmergencyBackup()}
              className="rounded-md bg-stone-900 px-3.5 py-2 text-sm text-white hover:bg-stone-800"
            >
              紧急导出工程备份 (.zip)
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-md border border-stone-300 px-3.5 py-2 text-sm text-stone-800 hover:bg-stone-50"
            >
              刷新页面恢复
            </button>
          </div>
        </div>
      </main>
    );
  }
}

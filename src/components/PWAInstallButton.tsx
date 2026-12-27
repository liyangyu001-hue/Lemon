import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={
          compact
            ? 'inline-flex items-center gap-1 min-h-[34px] px-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0'
            : 'w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{compact ? '装 App' : isInstallable ? '一键安装独立应用' : '安装桌面 / 手机 App'}</span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FBF9F2] border border-amber-200 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4 text-amber-600" />
                </div>
                <div>
                  <h3 id="pwa-guide-title" className="text-base font-semibold text-slate-900">
                    将 Lemon 安装为独立 App
                  </h3>
                  <p className="text-xs text-slate-500">
                    支持 iOS、Android、macOS 与 Windows 独立窗口运行
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭安装引导"
                onClick={() => setShowGuide(false)}
                className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-600 leading-relaxed">
              {isIOS ? (
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-1.5">
                  <p className="font-semibold text-slate-900">iPhone / iPad（Safari）</p>
                  <p>1. 点击 Safari 底部工具栏的「分享」图标。</p>
                  <p>2. 向下滑动并点击「添加到主屏幕」，即可作为全屏独立 App 使用。</p>
                </div>
              ) : (
                <>
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-1">
                    <p className="font-semibold text-slate-900">macOS / Windows（Chrome · Edge · Safari）</p>
                    <p>在独立窗口打开分享链接后，点击地址栏右侧的「安装 Lemon」图标（Safari 点击顶部菜单：文件 → 添加到程序坞），即可固定为独立桌面软件。</p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-1">
                    <p className="font-semibold text-slate-900">iOS / Android 手机端</p>
                    <p>iPhone 用 Safari 点击「分享 → 添加到主屏幕」；Android 用 Chrome 点击菜单「安装应用」，即可获得柠檬图标与无地址栏的独立 App 体验。</p>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
            >
              知道了
            </button>
          </div>
        </div>
      )}
    </>
  );
}

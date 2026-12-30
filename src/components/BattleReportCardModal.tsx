import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MessageSquarePlus,
  Pin,
  RotateCcw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { MarkdownView } from './MarkdownView';
import {
  exportBattleReportMarkdown,
  type BattleReportCard,
} from '../utils/battleReportLogic';

interface BattleReportCardModalProps {
  report: BattleReportCard | null;
  onClose: () => void;
  onTogglePin?: (report: BattleReportCard) => void;
  onDelete?: (id: string) => void;
  onFollowUp?: (report: BattleReportCard) => void;
  onReuseSquad?: (report: BattleReportCard) => void;
}

export function BattleReportCardModal({
  report,
  onClose,
  onTogglePin,
  onDelete,
  onFollowUp,
  onReuseSquad,
}: BattleReportCardModalProps) {
  const { t, formatDate } = useI18n();
  const [copiedMode, setCopiedMode] = useState<'md' | 'share' | null>(null);

  if (!report) return null;

  const mdContent = exportBattleReportMarkdown(report);
  const shareUrl = `${window.location.origin}/share/report/${encodeURIComponent(report.id)}`;

  const handleCopy = async (mode: 'md' | 'share') => {
    try {
      await navigator.clipboard.writeText(mode === 'md' ? mdContent : shareUrl);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 2200);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleDownloadMd = () => {
    const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lemon-report-${report.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`战队战报：${report.topic}`}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-gradient-to-r from-amber-50/70 via-white to-blue-50/50">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-blue-700 flex items-center gap-1.5">
              <img src="/lemon-mark.svg" alt="Lemon" className="w-4 h-4 shrink-0" />
              <span>Lemon {t('battleReport.title')}</span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-slate-500">{report.id}</span>
            </p>
            <h2 className="text-lg font-bold text-slate-900 mt-1 break-words">{report.topic}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('battleReport.generatedAt', { date: formatDate(report.createdAt) })} · {report.stats.totalTurns} turns ·{' '}
              {report.stats.totalChars} chars · ≈{report.stats.totalApproxTokens} tok
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onTogglePin && (
              <button
                type="button"
                aria-label={report.pinned ? '取消置顶' : '收藏置顶'}
                onClick={() => onTogglePin(report)}
                className={`p-2 rounded-lg border transition-colors ${
                  report.pinned
                    ? 'bg-amber-100 border-amber-300 text-amber-800'
                    : 'bg-white border-slate-200 text-slate-500 hover:text-slate-900'
                }`}
              >
                <Pin className="w-4 h-4" />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                aria-label="删除战报"
                onClick={() => onDelete(report.id)}
                className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 bg-white"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              aria-label="关闭战报"
              onClick={onClose}
              className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 bg-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {report.snapshotDataUrl && (
            <img
              src={report.snapshotDataUrl}
              alt="3D 像素水果工作室快照"
              className="w-full max-h-60 object-cover rounded-xl border border-slate-200 bg-slate-50"
            />
          )}

          {/* Fruit Participants Quote Strip */}
          {report.participants.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {report.participants.map((p) => (
                <div
                  key={p.agentId || p.name}
                  className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      {p.fruitEmoji} {p.name}{' '}
                      <span className="font-normal text-slate-500">· {p.personalityEmoji} {p.personalityLabel}</span>
                    </span>
                    <span className="font-mono text-[11px] text-blue-700 font-semibold">
                      {p.turns}轮 / {p.sharePct}%
                    </span>
                  </div>
                  {p.topQuote && (
                    <p className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed">
                      “{p.topQuote}”
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Executive Summary */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
              {t('battleReport.summary')}
            </h3>
            <MarkdownView content={report.summary || '（暂无汇总）'} />
          </div>

          {/* Verbatim Turns */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
              完整群聊逐字记录（与导出 Markdown 逐字一致）
            </h3>
            {report.turns.map((turn) => (
              <div
                key={turn.turnId}
                className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1.5"
              >
                <p className="text-xs font-semibold text-slate-900">
                  {turn.senderName}{' '}
                  <span className="font-normal text-slate-500">· {turn.senderRole}</span>
                </p>
                <MarkdownView content={turn.content} />
              </div>
            ))}
          </div>
        </div>

        {/* Footer Actions (Retention & Export Hooks) */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {onFollowUp && (
              <button
                type="button"
                onClick={() => {
                  onFollowUp(report);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                {t('battleReport.followUp')}
              </button>
            )}
            {onReuseSquad && (
              <button
                type="button"
                onClick={() => {
                  onReuseSquad(report);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('battleReport.reuse')}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopy('md')}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
            >
              {copiedMode === 'md' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedMode === 'md' ? t('common.copied') : t('common.copy')} MD
            </button>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              {t('battleReport.exportMd')}
            </button>
            <button
              type="button"
              onClick={() => void handleCopy('share')}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg"
            >
              {copiedMode === 'share' ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
              {copiedMode === 'share' ? t('battleReport.copiedLink') : t('battleReport.share')}
            </button>
            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="新窗口打开只读分享页"
              className="p-2 text-slate-500 hover:text-slate-900 bg-white border border-slate-200 rounded-lg"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

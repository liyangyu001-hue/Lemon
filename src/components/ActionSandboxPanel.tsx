import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  FileCode2,
  FolderLock,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  approveSandboxAction,
  deleteSandboxAction,
  fetchActionProposals,
  planSandboxActions,
  proposeSandboxAction,
  rejectSandboxAction,
} from '../lib/apiClient';
import type { ActionProposal } from '../utils/actionSandboxLogic';

interface ActionSandboxPanelProps {
  onToast: (msg: string) => void;
}

export function ActionSandboxPanel({ onToast }: ActionSandboxPanelProps) {
  const { t } = useI18n();
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [proposals, setProposals] = useState<ActionProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [goal, setGoal] = useState('');
  const [planning, setPlanning] = useState(false);

  const [showManual, setShowManual] = useState(false);
  const [manualPath, setManualPath] = useState('PLAN.md');
  const [manualTitle, setManualTitle] = useState('');
  const [manualContent, setManualContent] = useState('');

  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    fetchActionProposals()
      .then((res) => {
        setWorkspaceRoot(res.workspaceRoot);
        setProposals(res.proposals);
      })
      .catch((err) => setError(err instanceof Error ? err.message : '加载沙箱列表失败'))
      .finally(() => setLoading(false));
  }, []);

  const handlePlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!goal.trim() || planning) return;
    setPlanning(true);
    setError(null);
    try {
      const res = await planSandboxActions({ goal: goal.trim(), agentName: 'Blueberry' });
      setWorkspaceRoot(res.workspaceRoot);
      setProposals(res.proposals);
      setGoal('');
      onToast(
        `Commander 已拆解 ${res.created.length} 条变更草案（请先看 Diff 再点批准执行）${
          res.skipped.length > 0 ? `，已拦截 ${res.skipped.length} 条高危操作` : ''
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '拆解失败');
    } finally {
      setPlanning(false);
    }
  };

  const handleManualPropose = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualPath.trim()) return;
    setError(null);
    try {
      const res = await proposeSandboxAction({
        kind: 'write_file',
        relativePath: manualPath.trim(),
        title: manualTitle.trim() || `写入 ${manualPath.trim()}`,
        content: manualContent,
        agentName: '用户草案',
      });
      setWorkspaceRoot(res.workspaceRoot);
      setProposals(res.proposals);
      setShowManual(false);
      setManualTitle('');
      setManualContent('');
      onToast('已生成带 Diff 的文件写入草案，等待人工批准');
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交草案失败');
    }
  };

  const handleApprove = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const res = await approveSandboxAction(id);
      setProposals(res.proposals);
      onToast(res.proposal.status === 'executed' ? '已批准并在沙箱内安全执行完成' : '执行未通过，请查看输出日志');
    } catch (err) {
      setError(err instanceof Error ? err.message : '执行失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (id: string) => {
    setBusyId(id);
    try {
      const res = await rejectSandboxAction(id);
      setProposals(res.proposals);
      onToast('已拒绝该变更草案');
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await deleteSandboxAction(id);
      setProposals(res.proposals);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  };

  return (
    <section className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FolderLock className="w-4 h-4 text-[#2563EB]" />
              {t('sandbox.title')}
            </h3>
            <p className="text-xs text-slate-500">
              {t('sandbox.subtitle')} · {t('sandbox.workspaceHint')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('sandbox.newProposal')}
          </button>
        </div>

        {workspaceRoot && (
          <div className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-slate-200 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate">
                {t('sandbox.targetPath')}: <code className="font-mono text-slate-900">{workspaceRoot}</code>
              </span>
            </span>
            <span className="text-[11px] text-slate-500 shrink-0">{t('sandbox.workspaceHint')}</span>
          </div>
        )}

        <form onSubmit={handlePlan} className="flex flex-col sm:flex-row gap-2">
          <input
            id="sandbox-goal-input"
            type="text"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="输入你想让团队真干的活，如：写一个批量重命名素材的 Python 脚本和 PLAN.md..."
            className="flex-1 min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
          <button
            type="submit"
            disabled={planning || !goal.trim()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {planning ? 'Commander 拆解中…' : 'Commander 生成 PLAN + Diff'}
          </button>
        </form>

        {showManual && (
          <form onSubmit={handleManualPropose} className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                placeholder="沙箱内相对路径，如 src/demo.py"
                className="px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="变更说明（可选）"
                className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <textarea
              rows={4}
              value={manualContent}
              onChange={(e) => setManualContent(e.target.value)}
              placeholder="输入文件内容…"
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowManual(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200 rounded-lg"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                提交至审批队列
              </button>
            </div>
          </form>
        )}

        {error && (
          <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
          正在加载沙箱变更队列…
        </div>
      ) : proposals.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center space-y-1.5">
          <FileCode2 className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700">{t('sandbox.empty')}</p>
          <p className="text-xs text-slate-500">{t('sandbox.subtitle')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {proposals.map((prop) => {
            const pending = prop.status === 'pending_approval';
            return (
              <article key={prop.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                        {prop.kind === 'write_file' ? <FileCode2 className="w-3.5 h-3.5" /> : <Terminal className="w-3.5 h-3.5" />}
                        {prop.kind === 'write_file' ? '写入文件' : '沙箱命令'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                          prop.safety === 'safe'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {prop.safety === 'safe' ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldAlert className="w-3.5 h-3.5" />}
                        {prop.safety === 'safe' ? '安全检查通过' : '需重点核验'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-medium ${
                          prop.status === 'executed'
                            ? 'bg-emerald-600 text-white'
                            : prop.status === 'rejected'
                              ? 'bg-slate-200 text-slate-600'
                              : prop.status === 'failed'
                                ? 'bg-red-600 text-white'
                                : 'bg-blue-50 text-blue-700 border border-blue-200'
                        }`}
                      >
                        {prop.status === 'pending_approval'
                          ? t('sandbox.pending')
                          : prop.status === 'executed'
                            ? t('sandbox.executed')
                            : prop.status === 'rejected'
                              ? t('sandbox.rejected')
                              : t('sandbox.failed')}
                      </span>
                      <span className="text-slate-400">{t('sandbox.proposer')}: {prop.agentName}</span>
                    </div>
                    <h4 className="text-sm font-semibold text-slate-900">{prop.title}</h4>
                    {prop.rationale && <p className="text-xs text-slate-500">{prop.rationale}</p>}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {pending && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === prop.id}
                          onClick={() => void handleApprove(prop.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {busyId === prop.id ? t('common.loading') : t('sandbox.approve')}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === prop.id}
                          onClick={() => void handleReject(prop.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          {t('sandbox.reject')}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label="删除草案"
                      onClick={() => void handleDelete(prop.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {prop.kind === 'run_command' && prop.command && (
                  <pre className="p-3 rounded-lg bg-slate-900 text-amber-200 text-xs font-mono overflow-x-auto">
                    $ {prop.command}
                  </pre>
                )}

                {prop.diffText && (
                  <div className="rounded-lg border border-slate-200 overflow-hidden bg-slate-950">
                    <div className="px-3 py-1.5 bg-slate-900 text-[11px] font-mono text-slate-300 flex items-center justify-between">
                      <span>{prop.relativePath}</span>
                      <span>
                        <span className="text-emerald-400">+{prop.addedLines || 0}</span>{' '}
                        <span className="text-rose-400">-{prop.removedLines || 0}</span>
                      </span>
                    </div>
                    <pre className="p-3 text-[11px] font-mono leading-relaxed overflow-x-auto max-h-60">
                      {prop.diffText.split('\n').map((line, i) => (
                        <div
                          key={i}
                          className={
                            line.startsWith('+') && !line.startsWith('+++')
                              ? 'text-emerald-300 bg-emerald-950/50'
                              : line.startsWith('-') && !line.startsWith('---')
                                ? 'text-rose-300 bg-rose-950/50'
                                : line.startsWith('@@')
                                  ? 'text-sky-300'
                                  : 'text-slate-300'
                          }
                        >
                          {line}
                        </div>
                      ))}
                    </pre>
                  </div>
                )}

                {prop.executionOutput && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <p className="text-[11px] font-semibold text-slate-700">执行回执</p>
                    <pre className="text-[11px] font-mono text-slate-700 whitespace-pre-wrap break-all">
                      {prop.executionOutput}
                    </pre>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

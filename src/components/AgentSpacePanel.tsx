import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronUp,
  Eye,
  FilePlus2,
  FileText,
  FolderOpen,
  Pin,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import { MarkdownView } from './MarkdownView';
import {
  createAgentMemory,
  createAgentSkill,
  deleteAgentMemory,
  deleteAgentSkill,
  deleteAgentWorkspaceFile,
  fetchAgentSpace,
  fetchAgentSpaceSummaries,
  saveAgentWorkspaceFile,
  updateAgentMemory,
  updateAgentSkill,
} from '../lib/apiClient';
import { sanitizeWorkspaceFileName } from '../utils/agentSpaceLogic';
import type {
  AgentConfig,
  AgentMemoryCategory,
  AgentSpaceSnapshot,
  AgentSpaceSummary,
} from '../types';

interface AgentSpacePanelProps {
  agents: AgentConfig[];
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
  onSyncAgentSkills?: (agentId: string, skillNames: string[]) => Promise<void>;
  onNotify?: (msg: string) => void;
}

const CATEGORY_META: Record<AgentMemoryCategory, { label: string; badgeClass: string }> = {
  preference: { label: '偏好习惯', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' },
  fact: { label: '项目事实', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  decision: { label: '决策经验', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  lesson: { label: '避坑记录', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' },
};

export function AgentSpacePanel({
  agents,
  selectedAgentId,
  onSelectAgent,
  onSyncAgentSkills,
  onNotify,
}: AgentSpacePanelProps) {
  const activeAgent = agents.find((a) => a.id === selectedAgentId) || agents[0];

  const [innerTab, setInnerTab] = useState<'memories' | 'skills' | 'files'>('memories');
  const [space, setSpace] = useState<AgentSpaceSnapshot | null>(null);
  const [summaries, setSummaries] = useState<Record<string, AgentSpaceSummary>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Memory form
  const [memTitle, setMemTitle] = useState('');
  const [memCategory, setMemCategory] = useState<AgentMemoryCategory>('preference');
  const [memContent, setMemContent] = useState('');
  const [memPinned, setMemPinned] = useState(true);
  const [memTags, setMemTags] = useState('');

  // Skill form
  const [skName, setSkName] = useState('');
  const [skTrigger, setSkTrigger] = useState('');
  const [skDesc, setSkDesc] = useState('');
  const [skInstructions, setSkInstructions] = useState('');
  const [expandedSkillId, setExpandedSkillId] = useState<string | null>(null);

  // Files state
  const [selectedFileName, setSelectedFileName] = useState('');
  const [fileDraft, setFileDraft] = useState('');
  const [newFileName, setNewFileName] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [savingFile, setSavingFile] = useState(false);

  const refreshSummaries = useCallback(async () => {
    try {
      const res = await fetchAgentSpaceSummaries();
      const map: Record<string, AgentSpaceSummary> = {};
      for (const s of res.summaries) map[s.agentId] = s;
      setSummaries(map);
    } catch {
      // Non-blocking badge refresh
    }
  }, []);

  const loadSpace = useCallback(async (agent: AgentConfig) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAgentSpace(agent);
      setSpace(res.space);
      setSelectedFileName((prev) => {
        if (prev && res.space.files.some((f) => f.name === prev)) return prev;
        return res.space.files[0]?.name || '';
      });
      await refreshSummaries();
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载专属空间失败（请确认本地 server.ts 正在运行）');
    } finally {
      setLoading(false);
    }
  }, [refreshSummaries]);

  useEffect(() => {
    if (activeAgent) {
      void loadSpace(activeAgent);
    }
  }, [activeAgent?.id, loadSpace]);

  useEffect(() => {
    if (!space) return;
    const match = space.files.find((f) => f.name === selectedFileName);
    if (match) {
      setFileDraft(match.content);
    } else if (space.files.length === 0) {
      setFileDraft('');
    }
  }, [selectedFileName, space]);

  const applyUpdatedSpace = (next: AgentSpaceSnapshot) => {
    setSpace(next);
    setSummaries((prev) => ({
      ...prev,
      [next.agentId]: {
        agentId: next.agentId,
        workspacePath: next.workspacePath,
        memoryCount: next.memories.length,
        pinnedMemoryCount: next.memories.filter((m) => m.pinned).length,
        skillCount: next.skills.length,
        enabledSkillCount: next.skills.filter((s) => s.enabled).length,
        fileCount: next.files.length,
        updatedAt: next.updatedAt,
      },
    }));
  };

  const handleAddMemory = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeAgent || !memTitle.trim() || !memContent.trim()) return;
    setError(null);
    try {
      const tags = memTags
        .split(/[,，、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await createAgentMemory(activeAgent.id, {
        title: memTitle.trim(),
        content: memContent.trim(),
        category: memCategory,
        pinned: memPinned,
        tags,
      });
      applyUpdatedSpace(res.space);
      setMemTitle('');
      setMemContent('');
      setMemTags('');
      onNotify?.(`已存入 ${activeAgent.name} 的专属记忆`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存记忆失败');
    }
  };

  const handleTogglePin = async (memoryId: string, pinned: boolean) => {
    if (!activeAgent) return;
    try {
      const res = await updateAgentMemory(activeAgent.id, memoryId, { pinned: !pinned });
      applyUpdatedSpace(res.space);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新置顶状态失败');
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    if (!activeAgent) return;
    try {
      const res = await deleteAgentMemory(activeAgent.id, memoryId);
      applyUpdatedSpace(res.space);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除记忆失败');
    }
  };

  const handleAddSkill = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeAgent || !skName.trim() || !skInstructions.trim()) return;
    setError(null);
    try {
      const res = await createAgentSkill(activeAgent.id, {
        name: skName.trim(),
        trigger: skTrigger.trim(),
        description: skDesc.trim() || skName.trim(),
        instructions: skInstructions.trim(),
        enabled: true,
      });
      applyUpdatedSpace(res.space);
      if (onSyncAgentSkills) {
        const enabledNames = res.space.skills.filter((s) => s.enabled).map((s) => s.name);
        await onSyncAgentSkills(activeAgent.id, enabledNames);
      }
      setSkName('');
      setSkTrigger('');
      setSkDesc('');
      setSkInstructions('');
      onNotify?.(`已为 ${activeAgent.name} 安装专属技能`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '新增技能失败');
    }
  };

  const handleToggleSkill = async (skillId: string, enabled: boolean) => {
    if (!activeAgent) return;
    try {
      const res = await updateAgentSkill(activeAgent.id, skillId, { enabled: !enabled });
      applyUpdatedSpace(res.space);
      if (onSyncAgentSkills) {
        const enabledNames = res.space.skills.filter((s) => s.enabled).map((s) => s.name);
        await onSyncAgentSkills(activeAgent.id, enabledNames);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换技能状态失败');
    }
  };

  const handleDeleteSkill = async (skillId: string) => {
    if (!activeAgent) return;
    try {
      const res = await deleteAgentSkill(activeAgent.id, skillId);
      applyUpdatedSpace(res.space);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除技能失败');
    }
  };

  const handleCreateFile = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeAgent) return;
    const safeName = sanitizeWorkspaceFileName(newFileName);
    if (!safeName) {
      setError('文件名不合法，仅允许中英文/数字/连字符，扩展名为 .md / .txt / .json');
      return;
    }
    setError(null);
    try {
      const initialContent = safeName.endsWith('.json')
        ? '{\n  "notes": []\n}\n'
        : `# ${safeName.replace(/\.(md|txt)$/i, '')}\n\n`;
      const res = await saveAgentWorkspaceFile(activeAgent.id, safeName, initialContent);
      applyUpdatedSpace(res.space);
      setSelectedFileName(res.file.name);
      setFileDraft(res.file.content);
      setNewFileName('');
      setPreviewMode(false);
      onNotify?.(`已创建文件 ${res.file.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建文件失败');
    }
  };

  const handleSaveFile = async () => {
    if (!activeAgent || !selectedFileName) return;
    setSavingFile(true);
    setError(null);
    try {
      const res = await saveAgentWorkspaceFile(activeAgent.id, selectedFileName, fileDraft);
      applyUpdatedSpace(res.space);
      onNotify?.(`已保存 ${selectedFileName} 到专属空间`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存文件失败');
    } finally {
      setSavingFile(false);
    }
  };

  const handleDeleteFile = async (name: string) => {
    if (!activeAgent) return;
    try {
      const res = await deleteAgentWorkspaceFile(activeAgent.id, name);
      applyUpdatedSpace(res.space);
      if (selectedFileName === name) {
        setSelectedFileName(res.space.files[0]?.name || '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除文件失败');
    }
  };

  if (!activeAgent) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        请先招募至少一名智能体以启用专属工作空间。
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Agent Switcher Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {agents.map((agent) => {
          const isSelected = agent.id === activeAgent.id;
          const sum = summaries[agent.id];
          return (
            <button
              key={agent.id}
              type="button"
              onClick={() => onSelectAgent(agent.id)}
              className={`text-left p-3.5 rounded-xl border transition-all flex items-center gap-3 ${
                isSelected
                  ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                  : 'bg-white text-slate-900 border-slate-200 hover:border-slate-300'
              }`}
            >
              <AgentAvatar src={agent.avatar} name={agent.name} size="md" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold truncate">{agent.name}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono shrink-0 ${
                      isSelected ? 'bg-white/15 text-slate-200' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {sum ? `${sum.memoryCount}/${sum.enabledSkillCount}/${sum.fileCount}` : '…'}
                  </span>
                </div>
                <p
                  className={`text-xs truncate mt-0.5 ${
                    isSelected ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {agent.role}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Isolated Space Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <AgentAvatar src={activeAgent.avatar} name={activeAgent.name} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  {activeAgent.name} 的专属工作空间
                </h3>
                <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                  <FolderOpen className="w-3 h-3" />
                  {space?.workspacePath || `data/agent-workspaces/${activeAgent.id}/`}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                本空间与其它同事物理隔离。执行单兵任务或圆桌协作时，置顶记忆与已启用技能会自动注入 {activeAgent.name} 的上下文。
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:inline-flex gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setInnerTab('memories')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                innerTab === 'memories' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Brain className="w-3.5 h-3.5" />
              记忆 ({space?.memories.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setInnerTab('skills')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                innerTab === 'skills' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              技能 ({space?.skills.filter((s) => s.enabled).length || 0}/{space?.skills.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setInnerTab('files')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                innerTab === 'files' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              文件柜 ({space?.files.length || 0})
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mx-5 mt-4 px-3.5 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        <div className="p-4 sm:p-5">
          {loading && !space ? (
            <p className="text-xs text-slate-500 py-8 text-center">正在加载专属空间…</p>
          ) : (
            <>
              {/* MEMORIES TAB */}
              {innerTab === 'memories' && space && (
                <div className="space-y-5">
                  <form onSubmit={handleAddMemory} className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <input
                        type="text"
                        value={memTitle}
                        onChange={(e) => setMemTitle(e.target.value)}
                        placeholder="记忆标题（例如：输出偏好 / 关键约束）"
                        className="md:col-span-2 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                      />
                      <select
                        aria-label="记忆分类"
                        value={memCategory}
                        onChange={(e) => setMemCategory(e.target.value as AgentMemoryCategory)}
                        className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                      >
                        <option value="preference">偏好习惯</option>
                        <option value="fact">项目事实</option>
                        <option value="decision">决策经验</option>
                        <option value="lesson">避坑记录</option>
                      </select>
                    </div>
                    <textarea
                      value={memContent}
                      onChange={(e) => setMemContent(e.target.value)}
                      rows={2}
                      placeholder={`写下希望 ${activeAgent.name} 长期记住的规则、事实或踩坑经验…`}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg resize-y"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          type="text"
                          value={memTags}
                          onChange={(e) => setMemTags(e.target.value)}
                          placeholder="标签（逗号分隔，可选）"
                          className="w-44 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={memPinned}
                            onChange={(e) => setMemPinned(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          置顶（优先注入 Prompt）
                        </label>
                      </div>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        写入专属记忆
                      </button>
                    </div>
                  </form>

                  <div className="space-y-2.5">
                    {space.memories.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-6">
                        还没有记忆条目，添加第一条后会在该智能体执行任务时自动生效。
                      </p>
                    ) : (
                      space.memories.map((m) => {
                        const meta = CATEGORY_META[m.category] || CATEGORY_META.fact;
                        return (
                          <div
                            key={m.id}
                            className={`p-3.5 rounded-xl border transition-colors ${
                              m.pinned ? 'bg-amber-50/40 border-amber-200' : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="text-sm font-semibold text-slate-900">{m.title}</h4>
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${meta.badgeClass}`}>
                                    {meta.label}
                                  </span>
                                  {m.pinned && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                                      优先注入
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                                  {m.content}
                                </p>
                                {m.tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                                    {m.tags.map((t) => (
                                      <span key={t} className="text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                        #{t}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  aria-label={m.pinned ? '取消置顶' : '置顶记忆'}
                                  onClick={() => void handleTogglePin(m.id, m.pinned)}
                                  className={`p-1.5 rounded-lg border transition-colors ${
                                    m.pinned
                                      ? 'text-amber-700 bg-amber-100 border-amber-200'
                                      : 'text-slate-400 border-slate-200 hover:text-slate-700'
                                  }`}
                                >
                                  <Pin className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="删除记忆"
                                  onClick={() => void handleDeleteMemory(m.id)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* SKILLS TAB */}
              {innerTab === 'skills' && space && (
                <div className="space-y-5">
                  <form onSubmit={handleAddSkill} className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={skName}
                        onChange={(e) => setSkName(e.target.value)}
                        placeholder="技能名称（例如：周报结构化汇总）"
                        className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        value={skTrigger}
                        onChange={(e) => setSkTrigger(e.target.value)}
                        placeholder="触发场景（例如：每周五复盘 / 撰写 PRD 时）"
                        className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                      />
                    </div>
                    <input
                      type="text"
                      value={skDesc}
                      onChange={(e) => setSkDesc(e.target.value)}
                      placeholder="一句话简介"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                    <textarea
                      value={skInstructions}
                      onChange={(e) => setSkInstructions(e.target.value)}
                      rows={3}
                      placeholder="执行 SOP / 技能指令（任务执行时会自动加载给该智能体）…"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg resize-y"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        新增专属技能
                      </button>
                    </div>
                  </form>

                  <div className="space-y-2.5">
                    {space.skills.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-6">暂无专属技能。</p>
                    ) : (
                      space.skills.map((sk) => {
                        const expanded = expandedSkillId === sk.id;
                        return (
                          <div
                            key={sk.id}
                            className={`p-3.5 rounded-xl border transition-colors ${
                              sk.enabled ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-75'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="text-sm font-semibold text-slate-900">{sk.name}</h4>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                      sk.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'
                                    }`}
                                  >
                                    {sk.enabled ? '任务执行时自动加载' : '已停用'}
                                  </span>
                                </div>
                                {sk.description && <p className="text-xs text-slate-600">{sk.description}</p>}
                                {sk.trigger && <p className="text-[11px] text-slate-400">触发场景：{sk.trigger}</p>}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void handleToggleSkill(sk.id, sk.enabled)}
                                  className={`px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
                                    sk.enabled
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {sk.enabled ? '已启用' : '启用'}
                                </button>
                                <button
                                  type="button"
                                  aria-label="展开或收起技能说明"
                                  onClick={() => setExpandedSkillId(expanded ? null : sk.id)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100"
                                >
                                  {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  aria-label="删除技能"
                                  onClick={() => void handleDeleteSkill(sk.id)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            {expanded && (
                              <pre className="mt-3 p-3 text-[11px] text-slate-700 bg-[#F8FAFC] border border-slate-200 rounded-lg whitespace-pre-wrap font-sans leading-relaxed">
                                {sk.instructions}
                              </pre>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* FILES TAB */}
              {innerTab === 'files' && space && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-4 space-y-3">
                    <form onSubmit={handleCreateFile} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newFileName}
                        onChange={(e) => setNewFileName(e.target.value)}
                        placeholder="新建文件，如 specs.md"
                        className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg shrink-0"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        新建
                      </button>
                    </form>

                    <div className="space-y-1.5">
                      {space.files.length === 0 ? (
                        <p className="text-xs text-slate-400 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                          文件柜为空
                        </p>
                      ) : (
                        space.files.map((f) => {
                          const active = f.name === selectedFileName;
                          return (
                            <div
                              key={f.name}
                              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                                active
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-[#F8FAFC] text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                              onClick={() => {
                                setSelectedFileName(f.name);
                                setFileDraft(f.content);
                              }}
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-mono font-medium truncate">{f.name}</p>
                                <p className={`text-[10px] ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                                  {f.sizeBytes} B
                                </p>
                              </div>
                              <button
                                type="button"
                                aria-label={`删除文件 ${f.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteFile(f.name);
                                }}
                                className={`p-1 rounded ${
                                  active ? 'text-slate-300 hover:text-white' : 'text-slate-400 hover:text-red-600'
                                }`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="lg:col-span-8 flex flex-col border border-slate-200 rounded-xl overflow-hidden min-h-[320px]">
                    <div className="px-3.5 py-2.5 bg-[#F8FAFC] border-b border-slate-200 flex items-center justify-between gap-2">
                      <span className="text-xs font-mono text-slate-700 truncate">
                        {selectedFileName || '请选择或新建文件'}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewMode((v) => !v)}
                          disabled={!selectedFileName}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-40"
                        >
                          <Eye className="w-3 h-3" />
                          {previewMode ? '编辑源码' : '预览'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveFile()}
                          disabled={!selectedFileName || savingFile}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md disabled:opacity-40"
                        >
                          <Save className="w-3 h-3" />
                          {savingFile ? '保存中…' : '保存文件'}
                        </button>
                      </div>
                    </div>

                    {selectedFileName ? (
                      previewMode ? (
                        <div className="p-4 flex-1 overflow-y-auto bg-white">
                          <MarkdownView content={fileDraft} />
                        </div>
                      ) : (
                        <textarea
                          value={fileDraft}
                          onChange={(e) => setFileDraft(e.target.value)}
                          className="flex-1 w-full p-4 text-xs font-mono text-slate-800 bg-white focus:outline-none resize-none leading-relaxed"
                          placeholder="输入 Markdown、文本或 JSON 内容…"
                        />
                      )
                    ) : (
                      <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
                        从左侧选择文件或新建一份参考文档
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

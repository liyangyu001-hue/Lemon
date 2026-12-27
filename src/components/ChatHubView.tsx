import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  Calendar,
  CheckCircle2,
  Circle,
  ClipboardPlus,
  FileText,
  Send,
  Users,
} from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import { MarkdownView } from './MarkdownView';
import { AGENT_AVATARS, getTodayIso } from '../lib/seedData';
import { buildWorkspaceContextPayload, sendMuseChat } from '../lib/apiClient';
import { recommendBestAgent, sortEventsChronologically } from '../utils/workspaceLogic';
import type {
  AgentConfig,
  ChatMessage,
  CompanyTask,
  Note,
  ScheduleEvent,
  UserWorkspace,
  WorkspaceTab,
} from '../types';

interface ChatHubViewProps {
  profile: UserWorkspace;
  notes: Note[];
  events: ScheduleEvent[];
  agents: AgentConfig[];
  tasks: CompanyTask[];
  chatMessages: ChatMessage[];
  onAppendMessage: (msg: Omit<ChatMessage, 'id' | 'timestamp'>) => void;
  onSaveAsNote: (draft: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Note>;
  onCreateTask: (draft: Omit<CompanyTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<CompanyTask>;
  onToggleEvent: (id: string, completed: boolean) => Promise<void>;
  onNavigate: (tab: WorkspaceTab) => void;
}

const QUICK_PROMPTS = [
  '帮我梳理今天的日程安排与高优重点',
  '给我拟一份 AI 公司本周迭代计划与分工',
  '总结我最近的笔记，提炼下一步行动清单',
];

export function ChatHubView({
  profile,
  notes,
  events,
  agents,
  tasks,
  chatMessages,
  onAppendMessage,
  onSaveAsNote,
  onCreateTask,
  onToggleEvent,
  onNavigate,
}: ChatHubViewProps) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [quickNoteTitle, setQuickNoteTitle] = useState('');
  const [quickNoteBody, setQuickNoteBody] = useState('');
  const [quickNoteError, setQuickNoteError] = useState<string | null>(null);

  const today = getTodayIso();
  const todayEvents = sortEventsChronologically(events.filter((e) => e.date === today));
  const pendingTasks = tasks.filter((t) => t.status !== 'completed' && t.status !== 'archived');

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3200);
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || loading) return;
    setError(null);
    if (!overrideText) setInput('');

    onAppendMessage({ role: 'user', content: text });
    setLoading(true);

    try {
      const context = buildWorkspaceContextPayload({
        companyName: profile.companyName,
        companyMission: profile.companyMission,
        notes,
        events,
        agents,
        tasks,
      });
      const res = await sendMuseChat({
        message: text,
        history: chatMessages.map((m) => ({ role: m.role, content: m.content })),
        context,
      });
      onAppendMessage({ role: 'assistant', content: res.reply });
    } catch (err) {
      setError(err instanceof Error ? err.message : '对话请求失败，请稍后再试。');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleSend();
  };

  const handleSaveReplyToNote = async (content: string) => {
    const firstLine = content
      .split('\n')
      .map((l) => l.replace(/^[#*\-\s]+/, '').trim())
      .find(Boolean);
    const title = (firstLine || 'Lemon 对话纪要').slice(0, 48);
    await onSaveAsNote({
      title,
      content,
      folder: '会议纪要',
      tags: ['Lemon 对话'],
      pinned: false,
      sourceAgent: 'Lemon',
    });
    showToast(`已归档至笔记库：《${title}》`);
  };

  const handleTurnReplyToTask = async (content: string) => {
    const firstLine = content
      .split('\n')
      .map((l) => l.replace(/^[#*\-\s]+/, '').trim())
      .find(Boolean);
    const title = (firstLine || '来自 Lemon 对话的跟进任务').slice(0, 60);
    const recommended = recommendBestAgent(agents, title, content);
    await onCreateTask({
      title,
      description: content.slice(0, 1200),
      assigneeAgentId: recommended?.id || agents[0]?.id || '',
      priority: 'medium',
      status: 'backlog',
      deliverable: '',
    });
    showToast(`已创建公司任务并指派给 ${recommended?.name || '团队成员'}`);
  };

  const handleQuickNoteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!quickNoteTitle.trim()) {
      setQuickNoteError('请填写灵感标题');
      return;
    }
    setQuickNoteError(null);
    await onSaveAsNote({
      title: quickNoteTitle.trim(),
      content: quickNoteBody.trim() || quickNoteTitle.trim(),
      folder: '灵感随笔',
      tags: ['速记'],
      pinned: false,
      sourceAgent: '用户',
    });
    setQuickNoteTitle('');
    setQuickNoteBody('');
    showToast('已保存至知识笔记库');
  };

  return (
    <div className="flex flex-col xl:flex-row gap-6 h-full min-h-0">
      {/* Main Conversational Canvas */}
      <section className="flex-1 min-w-0 flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-3 min-w-0">
            <AgentAvatar src={AGENT_AVATARS.chief} name="Lemon" size="md" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">Lemon · 个人参谋中枢</h2>
              <p className="text-xs text-slate-500 truncate">
                已关联 {notes.length} 篇笔记 · 今日 {todayEvents.length} 项日程 · {agents.length} 位公司智能体
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('collab')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            进入结伴工作台
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {feedback && (
          <div
            role="status"
            className="mx-5 mt-3 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg"
          >
            {feedback}
          </div>
        )}

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {chatMessages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'assistant' && (
                <AgentAvatar src={AGENT_AVATARS.chief} name="Lemon" size="sm" />
              )}
              <div
                className={`max-w-2xl rounded-xl px-4 py-3 ${
                  msg.role === 'user'
                    ? 'bg-slate-900 text-white text-sm leading-relaxed'
                    : 'bg-[#F8FAFC] border border-slate-200 text-slate-800'
                }`}
              >
                {msg.role === 'user' ? (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                ) : (
                  <>
                    <MarkdownView content={msg.content} />
                    <div className="flex flex-wrap items-center gap-2 mt-3 pt-2.5 border-t border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => void handleSaveReplyToNote(msg.content)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors whitespace-nowrap"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        存为笔记
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTurnReplyToTask(msg.content)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors whitespace-nowrap"
                      >
                        <ClipboardPlus className="w-3.5 h-3.5" />
                        派发公司任务
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex items-start gap-3">
              <AgentAvatar src={AGENT_AVATARS.chief} name="Lemon" size="sm" />
              <div className="px-4 py-3 rounded-xl bg-[#F8FAFC] border border-slate-200 text-sm text-slate-500">
                Lemon 正在结合你的笔记、日程与公司团队上下文思考...
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700"
            >
              {error}
            </div>
          )}
        </div>

        {/* Prompt Starters & Composer */}
        <div className="border-t border-slate-200 p-4 space-y-3 bg-white">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => void handleSend(q)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 hover:text-slate-900 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="lemon-chat-input" className="sr-only">
              向 Lemon 发送指令或提问
            </label>
            <input
              id="lemon-chat-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="输入想法、日程安排，或让 Lemon 协调智能体团队处理任务..."
              className="flex-1 min-h-[44px] px-4 py-2.5 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="发送消息"
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">发送</span>
            </button>
          </form>
        </div>
      </section>

      {/* Right Context Rail: Today Schedule + Quick Capture + Company Pulse */}
      <aside className="w-full xl:w-80 shrink-0 flex flex-col gap-5">
        {/* Today Schedule Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-500" />
              今日日程
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              全部日程
            </button>
          </div>

          {todayEvents.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">今日暂无排期日程，可前往日程页添加。</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {todayEvents.slice(0, 4).map((evt) => (
                <li key={evt.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5">
                  <button
                    type="button"
                    aria-label={evt.completed ? `取消完成 ${evt.title}` : `标记完成 ${evt.title}`}
                    onClick={() => void onToggleEvent(evt.id, !evt.completed)}
                    className="mt-0.5 text-slate-400 hover:text-[#2563EB] transition-colors shrink-0"
                  >
                    {evt.completed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Circle className="w-4 h-4" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-medium truncate ${
                        evt.completed ? 'line-through text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {evt.title}
                    </p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                      {evt.startTime} - {evt.endTime} · {evt.category}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Quick Note Capture */}
        <form
          onSubmit={handleQuickNoteSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-500" />
              随手记灵感
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('notes')}
              className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              打开笔记库
            </button>
          </div>
          <label htmlFor="quick-note-title" className="sr-only">
            灵感标题
          </label>
          <input
            id="quick-note-title"
            type="text"
            value={quickNoteTitle}
            onChange={(e) => setQuickNoteTitle(e.target.value)}
            placeholder="记下一个想法或会议主题..."
            className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
          <label htmlFor="quick-note-body" className="sr-only">
            灵感内容
          </label>
          <textarea
            id="quick-note-body"
            rows={2}
            value={quickNoteBody}
            onChange={(e) => setQuickNoteBody(e.target.value)}
            placeholder="补充关键要点（可选）..."
            className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg resize-none focus:outline-none focus:border-[#2563EB]"
          />
          {quickNoteError && <p className="text-xs text-red-600">{quickNoteError}</p>}
          <button
            type="submit"
            className="w-full min-h-[40px] px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
          >
            存入笔记库
          </button>
        </form>

        {/* Company Snapshot */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-500" />
              {profile.companyName}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('company')}
              className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              管理团队
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-left">
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-100">
              <p className="text-xs text-slate-500">在岗智能体</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {agents.length}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-100">
              <p className="text-xs text-slate-500">待推进任务</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {pendingTasks.length}
              </p>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}

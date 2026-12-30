import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { MarkdownView } from './MarkdownView';
import { runScheduleAssist } from '../lib/apiClient';
import { getOffsetDateIso, getTodayIso } from '../lib/seedData';
import {
  detectScheduleConflicts,
  sortEventsChronologically,
  validateEventDraft,
} from '../utils/workspaceLogic';
import type { AgentConfig, CompanyTask, PriorityLevel, ScheduleEvent } from '../types';

interface ScheduleViewProps {
  events: ScheduleEvent[];
  agents: AgentConfig[];
  tasks: CompanyTask[];
  onCreateEvent: (draft: Omit<ScheduleEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<ScheduleEvent>;
  onToggleEvent: (id: string, completed: boolean) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
}

export function ScheduleView({
  events,
  agents,
  tasks,
  onCreateEvent,
  onToggleEvent,
  onDeleteEvent,
}: ScheduleViewProps) {
  const { t, formatDate } = useI18n();
  const [selectedDate, setSelectedDate] = useState(getTodayIso());
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [title, setTitle] = useState('');
  const [startTime, setStartTime] = useState('16:00');
  const [endTime, setEndTime] = useState('17:00');
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [category, setCategory] = useState('深度工作');
  const [assignedAgentId, setAssignedAgentId] = useState(agents[0]?.id || '');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [aiBrief, setAiBrief] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const dateStrip = useMemo(() => {
    return Array.from({ length: 7 }, (_, idx) => {
      const iso = getOffsetDateIso(idx - 1);
      const d = new Date(`${iso}T00:00:00`);
      return {
        iso,
        weekday: formatDate(d, { weekday: 'short' }),
        dayNum: d.getDate(),
        isToday: iso === getTodayIso(),
      };
    });
  }, [formatDate]);

  const dayEvents = useMemo(
    () => sortEventsChronologically(events.filter((e) => e.date === selectedDate)),
    [events, selectedDate]
  );

  const conflicts = useMemo(
    () => detectScheduleConflicts(events, selectedDate),
    [events, selectedDate]
  );

  const completedCount = dayEvents.filter((e) => e.completed).length;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const err = validateEventDraft({ title, date: selectedDate, startTime, endTime });
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    await onCreateEvent({
      title: title.trim(),
      date: selectedDate,
      startTime,
      endTime,
      priority,
      category: category.trim() || '规划',
      completed: false,
      notes: notes.trim(),
      assignedAgentId,
    });
    setTitle('');
    setNotes('');
    setShowCreateForm(false);
  };

  const handleRunBrief = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await runScheduleAssist({
        date: selectedDate,
        events: dayEvents.map((e) => ({
          title: e.title,
          startTime: e.startTime,
          endTime: e.endTime,
          priority: e.priority,
          completed: e.completed,
        })),
        tasks: tasks
          .filter((t) => t.status !== 'completed' && t.status !== 'archived')
          .map((t) => ({ title: t.title, priority: t.priority, status: t.status })),
      });
      setAiBrief(res.brief);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI 日程巡检失败。');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Date Scroller */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{t('nav.schedule')}</h2>
            <p className="text-xs text-slate-500 tabular-nums mt-0.5">
              {formatDate(`${selectedDate}T00:00:00`, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' })} · {dayEvents.length} · {t('schedule.completed')} {completedCount}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleRunBrief()}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
              {aiLoading ? t('common.loading') : t('schedule.brief')}
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('schedule.newEvent')}
            </button>
          </div>
        </div>

        {/* Balanced 7-Day Date Strip */}
        <div className="grid grid-cols-7 gap-2 overflow-x-auto no-scrollbar pb-1">
          {dateStrip.map((item) => {
            const active = item.iso === selectedDate;
            const count = events.filter((e) => e.date === item.iso).length;
            return (
              <button
                key={item.iso}
                type="button"
                onClick={() => setSelectedDate(item.iso)}
                className={`min-w-[60px] min-h-[64px] px-2 py-2 rounded-xl border text-center transition-colors ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-[#F8FAFC] text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className={`text-[11px] truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {item.weekday}
                  {item.isToday ? ` · ${t('schedule.today')}` : ''}
                </div>
                <div className="text-base font-semibold tabular-nums mt-0.5">{item.dayNum}</div>
                <div className={`text-[11px] tabular-nums ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                  {count}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Conflict Alert */}
      {conflicts.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm space-y-1">
            <p className="font-semibold">检测到 {conflicts.length} 处日程时间重叠</p>
            {conflicts.map((c, idx) => (
              <p key={idx} className="text-xs text-amber-800">
                「{c.firstTitle}」与「{c.secondTitle}」重叠 {c.overlapMinutes} 分钟，建议调整排期或委派给智能体跟进。
              </p>
            ))}
          </div>
        </div>
      )}

      {/* New Event Form */}
      {showCreateForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">添加日程（{selectedDate}）</h3>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              取消
            </button>
          </div>
          {formError && (
            <div role="alert" className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label htmlFor="event-title" className="block text-xs font-medium text-slate-600 mb-1">
                日程主题
              </label>
              <input
                id="event-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：与产品智能体评审 Q2 路线图"
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label htmlFor="event-start" className="block text-xs font-medium text-slate-600 mb-1">
                开始时间
              </label>
              <input
                id="event-start"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="event-end" className="block text-xs font-medium text-slate-600 mb-1">
                结束时间
              </label>
              <input
                id="event-end"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="event-priority" className="block text-xs font-medium text-slate-600 mb-1">
                优先级
              </label>
              <select
                id="event-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
              >
                <option value="high">高优先级</option>
                <option value="medium">中优先级</option>
                <option value="low">低优先级</option>
              </select>
            </div>
            <div>
              <label htmlFor="event-agent" className="block text-xs font-medium text-slate-600 mb-1">
                协同智能体
              </label>
              <select
                id="event-agent"
                value={assignedAgentId}
                onChange={(e) => setAssignedAgentId(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
              >
                <option value="">仅本人处理</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}（{a.role}）
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="event-category" className="block text-xs font-medium text-slate-600 mb-1">
                分类
              </label>
              <input
                id="event-category"
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="规划 / 产品 / 研发 / 深度工作"
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="event-notes" className="block text-xs font-medium text-slate-600 mb-1">
                备注
              </label>
              <input
                id="event-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="会前准备或交付物说明"
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              保存日程
            </button>
          </div>
        </form>
      )}

      {/* AI Schedule Brief */}
      {aiError && (
        <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
          {aiError}
        </div>
      )}
      {aiBrief && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Lemon 日程巡检建议</h3>
            <button
              type="button"
              onClick={() => setAiBrief(null)}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              收起
            </button>
          </div>
          <MarkdownView content={aiBrief} />
        </section>
      )}

      {/* Timeline List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">时间轴清单</h3>
          <span className="text-xs text-slate-500 tabular-nums">按时间顺序排列</span>
        </div>

        {dayEvents.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-500">这一天还没有安排日程，享受深度专注时光，或新建一项计划。</p>
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              安排第一项日程
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {dayEvents.map((evt) => {
              const linkedAgent = agents.find((a) => a.id === evt.assignedAgentId);
              return (
                <li
                  key={evt.id}
                  className="px-5 py-4 flex items-start gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <button
                    type="button"
                    aria-label={evt.completed ? `取消完成 ${evt.title}` : `标记完成 ${evt.title}`}
                    onClick={() => void onToggleEvent(evt.id, !evt.completed)}
                    className="min-w-[36px] min-h-[36px] -ml-1 flex items-center justify-center text-slate-400 hover:text-[#2563EB] shrink-0"
                  >
                    {evt.completed ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    ) : (
                      <Circle className="w-5 h-5" />
                    )}
                  </button>

                  <div className="w-24 shrink-0 pt-1">
                    <div className="flex items-center gap-1 text-xs font-mono font-medium text-slate-700 tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {evt.startTime}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 tabular-nums pl-4.5 mt-0.5">
                      至 {evt.endTime}
                    </div>
                  </div>

                  <div className="flex-1 min-w-0 pt-0.5">
                    <p
                      className={`text-sm font-semibold ${
                        evt.completed ? 'line-through text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {evt.title}
                    </p>
                    {evt.notes && <p className="text-xs text-slate-500 mt-1">{evt.notes}</p>}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-2">
                      <span>{evt.category}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          evt.priority === 'high'
                            ? 'text-red-600 font-medium'
                            : evt.priority === 'medium'
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }
                      >
                        {t(`schedule.priority.${evt.priority}`)}
                      </span>
                      {linkedAgent && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>协同：{linkedAgent.name}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={`删除日程 ${evt.title}`}
                    onClick={() => void onDeleteEvent(evt.id)}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-red-600 rounded-lg transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

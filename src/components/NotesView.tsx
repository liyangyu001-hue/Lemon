import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  ClipboardPlus,
  Eye,
  FileEdit,
  Pin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { MarkdownView } from './MarkdownView';
import { runNoteAssist } from '../lib/apiClient';
import { getTodayIso } from '../lib/seedData';
import { validateLocalImportFile } from '../utils/localBrainRagLogic';
import { filterNotes, recommendBestAgent, validateNoteDraft } from '../utils/workspaceLogic';
import type { AgentConfig, CompanyTask, Note, ScheduleEvent } from '../types';

interface NotesViewProps {
  notes: Note[];
  agents: AgentConfig[];
  onCreateNote: (draft: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Note>;
  onUpdateNote: (
    id: string,
    updates: Partial<Pick<Note, 'title' | 'content' | 'folder' | 'tags' | 'pinned' | 'sourceAgent'>>
  ) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  onCreateTask: (draft: Omit<CompanyTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<CompanyTask>;
  onCreateEvent: (draft: Omit<ScheduleEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<ScheduleEvent>;
}

const FOLDERS = ['全部', '架构设计', '产品规划', '会议纪要', '个人复盘', '灵感随笔'];
const FOLDER_LABEL_KEYS: Record<string, string> = {
  全部: 'notes.folders.all',
  架构设计: 'notes.folders.arch',
  产品规划: 'notes.folders.product',
  会议纪要: 'notes.folders.meeting',
  个人复盘: 'notes.folders.review',
  灵感随笔: 'notes.folders.idea',
};

export function NotesView({
  notes,
  agents,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onCreateTask,
  onCreateEvent,
}: NotesViewProps) {
  const { t } = useI18n();
  const folderLabel = (f: string) => (FOLDER_LABEL_KEYS[f] ? t(FOLDER_LABEL_KEYS[f]) : f);
  const [search, setSearch] = useState('');
  const [activeFolder, setActiveFolder] = useState('全部');
  const [selectedId, setSelectedId] = useState<string>(notes[0]?.id || '');
  const [mobileShowEditor, setMobileShowEditor] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    let imported = 0;
    const errors: string[] = [];
    for (const file of Array.from(fileList)) {
      const check = validateLocalImportFile(file.name, file.size);
      if (!check.ok) {
        errors.push(`${file.name}: ${check.error}`);
        continue;
      }
      const text = await file.text();
      await onCreateNote({
        title: file.name,
        content: text,
        folder: '架构设计',
        tags: ['本地导入'],
        pinned: false,
        sourceAgent: '本地文件',
      });
      imported += 1;
    }
    if (imported > 0) {
      flashStatus(`已导入 ${imported} 个本地文件（对话时自动按句子级精准裁剪，大幅省 Token）`);
    }
    if (errors.length > 0) {
      setFormError(errors[0]);
    }
  };

  const [isCreating, setIsCreating] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState('灵感随笔');
  const [tagsText, setTagsText] = useState('');
  const [content, setContent] = useState('');
  const [pinned, setPinned] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [aiLoading, setAiLoading] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [extracted, setExtracted] = useState<{
    summary: string;
    tags: string[];
    suggestedTasks: Array<{ title: string; description: string; priority: 'low' | 'medium' | 'high' }>;
    suggestedEvent?: { title: string; startTime: string; endTime: string; category: string };
  } | null>(null);

  const filteredNotes = useMemo(
    () => filterNotes(notes, { query: search, folder: activeFolder }),
    [notes, search, activeFolder]
  );

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedId) || null,
    [notes, selectedId]
  );

  useEffect(() => {
    if (isCreating) return;
    if (selectedNote) {
      setTitle(selectedNote.title);
      setFolder(selectedNote.folder);
      setTagsText(selectedNote.tags.join('、'));
      setContent(selectedNote.content);
      setPinned(selectedNote.pinned);
      setFormError(null);
      setAiSummary(null);
      setExtracted(null);
      setAiError(null);
    } else if (filteredNotes.length > 0) {
      setSelectedId(filteredNotes[0].id);
    }
  }, [selectedNote, isCreating, filteredNotes]);

  const flashStatus = (msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => setStatusMessage(null), 3000);
  };

  const startNewNote = () => {
    setIsCreating(true);
    setMobileShowEditor(true);
    setPreviewMode(false);
    setTitle('');
    setFolder(activeFolder === '全部' ? '灵感随笔' : activeFolder);
    setTagsText('');
    setContent('');
    setPinned(false);
    setFormError(null);
    setAiSummary(null);
    setExtracted(null);
    setAiError(null);
  };

  const selectNote = (note: Note) => {
    setIsCreating(false);
    setSelectedId(note.id);
    setMobileShowEditor(true);
    setPreviewMode(false);
  };

  const parseTags = (raw: string) =>
    raw
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

  const handleSave = async () => {
    const tags = parseTags(tagsText);
    const err = validateNoteDraft({ title, content, folder, tags });
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);

    if (isCreating) {
      const created = await onCreateNote({
        title: title.trim(),
        content,
        folder,
        tags,
        pinned,
        sourceAgent: '用户',
      });
      setIsCreating(false);
      setSelectedId(created.id);
      flashStatus('新笔记已保存');
    } else if (selectedNote) {
      await onUpdateNote(selectedNote.id, {
        title: title.trim(),
        content,
        folder,
        tags,
        pinned,
      });
      flashStatus('笔记修改已保存');
    }
  };

  const handleDelete = async () => {
    if (!selectedNote) return;
    await onDeleteNote(selectedNote.id);
    const remaining = notes.filter((n) => n.id !== selectedNote.id);
    setSelectedId(remaining[0]?.id || '');
    setMobileShowEditor(false);
    flashStatus('笔记已删除');
  };

  const handleAiAssist = async (mode: 'summarize' | 'structure' | 'extract_actions') => {
    if (!content.trim()) {
      setAiError('请先填写笔记内容再调用 AI 整理。');
      return;
    }
    setAiLoading(mode);
    setAiError(null);
    try {
      const res = await runNoteAssist({ mode, title: title || '未命名笔记', content });
      if (mode === 'structure' && res.result) {
        setContent(res.result);
        setPreviewMode(true);
        flashStatus('已完成结构化整理，请确认后保存');
      } else if (mode === 'summarize' && res.result) {
        setAiSummary(res.result);
      } else if (mode === 'extract_actions' && res.extracted) {
        setExtracted(res.extracted);
        if (res.extracted.tags?.length) {
          const merged = Array.from(new Set([...parseTags(tagsText), ...res.extracted.tags])).slice(0, 10);
          setTagsText(merged.join('、'));
        }
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI 笔记整理失败。');
    } finally {
      setAiLoading(null);
    }
  };

  const handleImportTask = async (taskItem: { title: string; description: string; priority: 'low' | 'medium' | 'high' }) => {
    const best = recommendBestAgent(agents, taskItem.title, taskItem.description);
    await onCreateTask({
      title: taskItem.title,
      description: taskItem.description,
      assigneeAgentId: best?.id || agents[0]?.id || '',
      priority: taskItem.priority,
      status: 'backlog',
      deliverable: '',
    });
    flashStatus(`已导入任务并指派给 ${best?.name || '团队成员'}`);
  };

  const handleImportEvent = async (evt: { title: string; startTime: string; endTime: string; category: string }) => {
    const start = /^\d{2}:\d{2}$/.test(evt.startTime) ? evt.startTime : '10:00';
    const end = /^\d{2}:\d{2}$/.test(evt.endTime) && evt.endTime > start ? evt.endTime : '11:00';
    await onCreateEvent({
      title: evt.title,
      date: getTodayIso(),
      startTime: start,
      endTime: end,
      priority: 'medium',
      category: evt.category || '规划',
      completed: false,
      notes: `从笔记《${title || '未命名笔记'}》提取`,
      assignedAgentId: agents[0]?.id || '',
    });
    flashStatus('已加入今日日程时间轴');
  };

  return (
    <div className="flex flex-col lg:flex-row gap-5 h-full min-h-0">
      {/* Left Column: Notes Directory */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void handleImportFiles(e.dataTransfer.files);
        }}
        className={`${
          mobileShowEditor ? 'hidden lg:flex' : 'flex'
        } w-full lg:w-80 xl:w-96 shrink-0 flex-col bg-white border rounded-xl overflow-hidden transition-colors ${
          dragOver ? 'border-[#2563EB] bg-blue-50/40' : 'border-slate-200'
        }`}
      >
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">{t('nav.notes')}</h2>
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={importInputRef}
                type="file"
                multiple
                accept=".md,.txt,.json,.ts,.tsx,.js,.jsx,.py,.css,.html,.yml,.yaml,.csv"
                className="hidden"
                onChange={(e) => {
                  void handleImportFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                title="支持拖拽或点击导入 .md / .txt / 代码文件"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                导入
              </button>
              <button
                type="button"
                onClick={startNewNote}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {t('notes.newNote')}
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="notes-search" className="sr-only">
              搜索笔记
            </label>
            <input
              id="notes-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索标题、正文或标签..."
              className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-1">
            {FOLDERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setActiveFolder(f)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeFolder === f
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {folderLabel(f)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filteredNotes.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-slate-500">当前筛选条件下暂无笔记。</p>
              <button
                type="button"
                onClick={startNewNote}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
              >
                创建第一篇笔记
              </button>
            </div>
          ) : (
            filteredNotes.map((note) => {
              const isSelected = !isCreating && note.id === selectedId;
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => selectNote(note)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    isSelected ? 'bg-[#EFF6FF]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900 line-clamp-1">{note.title}</p>
                    {note.pinned && <Pin className="w-3.5 h-3.5 text-[#2563EB] shrink-0 mt-0.5" />}
                  </div>
                  <p className="text-xs text-slate-500 line-clamp-2 mt-1 leading-relaxed">
                    {note.content.replace(/[#*`]/g, '').slice(0, 90) || '空白笔记'}
                  </p>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-2">
                    <span>{folderLabel(note.folder)}</span>
                    {note.tags.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{note.tags.join(' / ')}</span>
                      </>
                    )}
                    {note.sourceAgent && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{note.sourceAgent}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Column: Markdown Editor & AI Knowledge Assistant */}
      <section
        className={`${
          mobileShowEditor ? 'flex' : 'hidden lg:flex'
        } flex-1 min-w-0 flex-col bg-white border border-slate-200 rounded-xl overflow-hidden`}
      >
        {!isCreating && !selectedNote ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-sm text-slate-500">选择左侧笔记查看详情，或新建一篇知识笔记。</p>
            <button
              type="button"
              onClick={startNewNote}
              className="px-4 py-2 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8]"
            >
              新建笔记
            </button>
          </div>
        ) : (
          <>
            {/* Editor Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileShowEditor(false)}
                  aria-label="返回笔记列表"
                  className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-600 hover:bg-slate-100"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPreviewMode(false)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      !previewMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <FileEdit className="w-3.5 h-3.5" />
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode(true)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      previewMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    预览
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPinned((p) => !p)}
                  aria-label={pinned ? '取消置顶笔记' : '置顶笔记'}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    pinned
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Pin className="w-3.5 h-3.5" />
                  {pinned ? '已置顶' : '置顶'}
                </button>
                {!isCreating && selectedNote && (
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    aria-label={`删除笔记 ${selectedNote.title}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 border border-slate-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  保存笔记
                </button>
              </div>
            </div>

            {/* AI Assistance Action Strip */}
            <div className="flex items-center gap-2 px-5 py-2.5 bg-[#F8FAFC] border-b border-slate-200 overflow-x-auto no-scrollbar">
              <span className="text-xs font-medium text-slate-500 flex items-center gap-1.5 mr-1 whitespace-nowrap shrink-0">
                <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
                Lemon
              </span>
              <button
                type="button"
                disabled={aiLoading !== null}
                onClick={() => void handleAiAssist('summarize')}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {aiLoading === 'summarize' ? t('common.loading') : t('notes.ai.summarize')}
              </button>
              <button
                type="button"
                disabled={aiLoading !== null}
                onClick={() => void handleAiAssist('structure')}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {aiLoading === 'structure' ? t('common.loading') : t('notes.ai.structure')}
              </button>
              <button
                type="button"
                disabled={aiLoading !== null}
                onClick={() => void handleAiAssist('extract_actions')}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {aiLoading === 'extract_actions' ? t('common.loading') : t('notes.ai.extract')}
              </button>
            </div>

            {/* Editor Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {statusMessage && (
                <div role="status" className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                  {statusMessage}
                </div>
              )}
              {formError && (
                <div role="alert" className="px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {formError}
                </div>
              )}
              {aiError && (
                <div role="alert" className="px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {aiError}
                </div>
              )}

              <div className="space-y-3">
                <label htmlFor="note-title-input" className="sr-only">
                  笔记标题
                </label>
                <input
                  id="note-title-input"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="输入笔记标题..."
                  className="w-full text-xl font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none border-b border-slate-100 pb-2"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="note-folder-select" className="block text-xs text-slate-500 mb-1">
                      所属分组
                    </label>
                    <select
                      id="note-folder-select"
                      value={folder}
                      onChange={(e) => setFolder(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    >
                      {FOLDERS.filter((f) => f !== '全部').map((f) => (
                        <option key={f} value={f}>
                          {folderLabel(f)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="note-tags-input" className="block text-xs text-slate-500 mb-1">
                      标签（用顿号或空格分隔）
                    </label>
                    <input
                      id="note-tags-input"
                      type="text"
                      value={tagsText}
                      onChange={(e) => setTagsText(e.target.value)}
                      placeholder="例如：架构、SOP、移动端"
                      className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              {previewMode ? (
                <div className="min-h-[260px] p-4 rounded-lg bg-[#F8FAFC] border border-slate-200">
                  <MarkdownView content={content || '暂无内容'} />
                </div>
              ) : (
                <div>
                  <label htmlFor="note-content-textarea" className="sr-only">
                    笔记正文
                  </label>
                  <textarea
                    id="note-content-textarea"
                    rows={12}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="支持 Markdown 语法记录想法、方案与会议纪要..."
                    className="w-full p-4 text-sm leading-relaxed text-slate-800 bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              )}

              {/* AI Summary Output */}
              {aiSummary && (
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900">AI 摘要提炼结果</h4>
                    <button
                      type="button"
                      onClick={() => {
                        setContent((prev) => `${prev}\n\n---\n## AI 摘要\n${aiSummary}`);
                        setAiSummary(null);
                        flashStatus('已追加至笔记末尾');
                      }}
                      className="text-xs font-medium text-[#2563EB] hover:underline"
                    >
                      追加到笔记
                    </button>
                  </div>
                  <MarkdownView content={aiSummary} />
                </div>
              )}

              {/* AI Extracted Tasks & Schedule */}
              {extracted && (
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-900">提取的可执行项</h4>
                  <p className="text-xs text-slate-600">{extracted.summary}</p>
                  <div className="space-y-2">
                    {extracted.suggestedTasks.map((t, idx) => (
                      <div
                        key={idx}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-white border border-slate-200 rounded-lg"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900">{t.title}</p>
                          <p className="text-xs text-slate-500 mt-0.5">{t.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleImportTask(t)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                        >
                          <ClipboardPlus className="w-3.5 h-3.5" />
                          派发至公司
                        </button>
                      </div>
                    ))}
                    {extracted.suggestedEvent && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-white border border-slate-200 rounded-lg">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900">
                            日程建议：{extracted.suggestedEvent.title}
                          </p>
                          <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                            {extracted.suggestedEvent.startTime} - {extracted.suggestedEvent.endTime} ·{' '}
                            {extracted.suggestedEvent.category}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleImportEvent(extracted.suggestedEvent!)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap shrink-0"
                        >
                          <CalendarPlus className="w-3.5 h-3.5" />
                          加入日程
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Building2,
  Check,
  Cpu,
  KeyRound,
  Play,
  Rocket,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { COMPANY_BLUEPRINTS, ROLE_TEMPLATES } from '../config/roleTemplates';
import {
  getModelArchetypeMeta,
  getPersonalityMeta,
  STUDIO_SCENE_TEMPLATES,
} from '../utils/studio3dLogic';
import type { AiBrainStatus } from '../lib/apiClient';
import type { AgentConfig, StudioSceneTemplate, UserWorkspace } from '../types';

interface StudioTourModalProps {
  open: boolean;
  onClose: (markCompleted: boolean) => void;
  profile: UserWorkspace;
  agents: AgentConfig[];
  brainStatus: AiBrainStatus | null;
  onOpenSettings: () => void;
  onUpdateProfile: (updates: {
    displayName: string;
    companyName: string;
    companyMission: string;
  }) => Promise<void>;
  onCreateAgent: (
    draft: Omit<AgentConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<AgentConfig>;
  onLaunchStudio: (scene: StudioSceneTemplate, prompt: string) => void;
}

const TOTAL_STEPS = 5;

export function StudioTourModal({
  open,
  onClose,
  profile,
  agents,
  brainStatus,
  onOpenSettings,
  onUpdateProfile,
  onCreateAgent,
  onLaunchStudio,
}: StudioTourModalProps) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const [selectedBpId, setSelectedBpId] = useState(COMPANY_BLUEPRINTS[0].id);
  const [companyName, setCompanyName] = useState(profile.companyName || COMPANY_BLUEPRINTS[0].name);
  const [companyMission, setCompanyMission] = useState(
    profile.companyMission || COMPANY_BLUEPRINTS[0].mission
  );
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>(
    COMPANY_BLUEPRINTS[0].defaultTemplateIds
  );
  const [selectedScene, setSelectedScene] = useState<StudioSceneTemplate>(
    COMPANY_BLUEPRINTS[0].recommendedScene
  );
  const [starterPrompt, setStarterPrompt] = useState(COMPANY_BLUEPRINTS[0].starterPrompt);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStep(0);
      setStatusMsg(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const applyBlueprint = (bpId: string) => {
    const bp = COMPANY_BLUEPRINTS.find((b) => b.id === bpId);
    if (!bp) return;
    setSelectedBpId(bp.id);
    setCompanyName(bp.name);
    setCompanyMission(bp.mission);
    setSelectedTemplateIds(bp.defaultTemplateIds);
    setSelectedScene(bp.recommendedScene);
    setStarterPrompt(bp.starterPrompt);
  };

  const toggleTemplate = (id: string) => {
    setSelectedTemplateIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 6)
    );
  };

  const handleSaveCompanyNext = async () => {
    if (companyName.trim()) {
      setBusy(true);
      try {
        await onUpdateProfile({
          displayName: profile.displayName,
          companyName: companyName.trim(),
          companyMission: companyMission.trim(),
        });
        setStatusMsg(`已为你创建「${companyName.trim()}」`);
      } finally {
        setBusy(false);
      }
    }
    setStep(2);
  };

  const handleHireSelectedNext = async () => {
    const toHire = ROLE_TEMPLATES.filter((t) => selectedTemplateIds.includes(t.id));
    if (toHire.length > 0) {
      setBusy(true);
      try {
        let hired = 0;
        for (const tpl of toHire) {
          const already = agents.some((a) => a.name === tpl.name);
          if (already) continue;
          await onCreateAgent({
            name: tpl.name,
            role: tpl.role,
            department: tpl.department,
            managerId: agents[0]?.id || '',
            avatar: '',
            systemPrompt: tpl.systemPrompt,
            skills: tpl.skills,
            heartbeatSchedule: '按群聊指令触发',
            monthlyBudget: 400,
            status: 'active',
            modelArchetype: tpl.modelArchetype,
            fruitSpecies: tpl.fruitSpecies,
            accentColor: tpl.accentColor,
            thinkingStyle: tpl.thinkingStyle,
            personality: tpl.personality,
            personalityNote: tpl.personalityNote,
            providerId: brainStatus?.activeProviderId || undefined,
            modelId: brainStatus?.activeModel || undefined,
            temperature: tpl.temperature,
          });
          hired += 1;
        }
        setStatusMsg(hired > 0 ? `已批量入职 ${hired} 位不同性格的新员工（共享同一个 API Key）` : '所选角色已在团队中，直接进入下一步');
      } finally {
        setBusy(false);
      }
    }
    setStep(3);
  };

  const handleFinishToStudio = () => {
    onClose(true);
    onLaunchStudio(selectedScene, starterPrompt);
  };

  const stepMeta = [
    { label: '欢迎体检', icon: Sparkles },
    { label: '开公司', icon: Building2 },
    { label: '多开员工', icon: Users },
    { label: '3D 群聊', icon: Play },
    { label: '统计调度', icon: BarChart3 },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('tour.title')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-6"
      onClick={() => onClose(false)}
    >
      <div
        className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] lemon-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Animated Top Progress Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-50 via-white to-blue-50 border-b border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative">
                <span className="absolute inset-0 rounded-xl bg-amber-300/60 lemon-pulse-ring" />
                <img
                  src="/lemon-mark.svg"
                  alt="Lemon"
                  className="relative w-9 h-9 rounded-xl border border-amber-200 bg-white p-1"
                />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  {t('tour.title')} · 1 分钟组建你的 AI 团队
                </h2>
                <p className="text-[11px] text-slate-500">
                  {t('tour.stepCounter', { current: step + 1, total: TOTAL_STEPS })} · {t('common.tour')}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={() => onClose(false)}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Step Dots */}
          <div className="grid grid-cols-5 gap-1.5">
            {stepMeta.map((sm, idx) => {
              const Icon = sm.icon;
              const done = idx < step;
              const active = idx === step;
              return (
                <button
                  key={sm.label}
                  type="button"
                  onClick={() => setStep(idx)}
                  className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-[11px] font-medium transition-all ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : done
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                  }`}
                >
                  {done ? <Check className="w-3 h-3" /> : <Icon className="w-3 h-3" />}
                  <span className="hidden sm:inline">{sm.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Animated Step Body */}
        <div key={step} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 lemon-slide-up">
          {statusMsg && (
            <div className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
              {statusMsg}
            </div>
          )}

          {/* STEP 0: Welcome & API Key Health */}
          {step === 0 && (
            <div className="flex flex-col items-center text-center py-4 space-y-4">
              <div className="relative">
                <div className="absolute -inset-3 rounded-full bg-amber-200/40 lemon-pulse-ring" />
                <img
                  src="/lemon-mark.svg"
                  alt="Lemon Mascot"
                  className="relative w-24 h-24 rounded-2xl border-2 border-amber-200 bg-amber-50 p-2 shadow-md lemon-float"
                />
              </div>
              <div className="space-y-1.5 max-w-lg">
                <h3 className="text-xl font-bold text-slate-900">
                  欢迎来到你的 3D 多性格 AI 公司！
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  只需 <strong>1 个 API Key</strong>，就能无限多开不同性格的员工——有急着搞钱的、拼命卷王、心思缜密的，也有端着咖啡摸鱼却脑洞超灵活的鬼才！他们将在 3D 工作室里实时走动、表情互动、群聊接力并汇报统计。
                </p>
              </div>
              <div
                className={`w-full max-w-md p-3.5 rounded-xl border flex items-center justify-between gap-3 text-left ${
                  brainStatus?.ready
                    ? 'bg-emerald-50 border-emerald-200'
                    : 'bg-amber-50 border-amber-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <KeyRound
                    className={`w-5 h-5 shrink-0 ${
                      brainStatus?.ready ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900">
                      {brainStatus?.ready
                        ? `共享引擎已就绪：${brainStatus.activeProviderName}（${brainStatus.activeModel}）`
                        : '尚未检测到 AI 密钥'}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {brainStatus?.ready
                        ? '接下来所有自定义员工都会自动复用这个 Key！'
                        : '点击右侧按钮填写任意 1 个 DeepSeek / Gemini / OpenAI 密钥即可开工。'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose(false);
                    onOpenSettings();
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 shrink-0"
                >
                  {brainStatus?.ready ? '管理密钥' : '去填写'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 1: Found Your Company */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">第 2 步：选一套蓝图，1 秒开公司</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  点击任意蓝图自动填充，你也可以改成自己喜欢的工作室名称与目标
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {COMPANY_BLUEPRINTS.map((bp) => (
                  <button
                    key={bp.id}
                    type="button"
                    onClick={() => applyBlueprint(bp.id)}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      selectedBpId === bp.id
                        ? 'bg-blue-50/70 border-[#2563EB] ring-1 ring-[#2563EB]'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <p className="text-sm font-semibold text-slate-900">{bp.name}</p>
                    <p className="text-[11px] text-slate-600 mt-1 leading-snug">{bp.tagline}</p>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">你的公司 / 工作室名称</label>
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">公司使命与主攻方向</label>
                  <input
                    type="text"
                    value={companyMission}
                    onChange={(e) => setCompanyMission(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: Multi-Clone Shared-Key Personalities */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  第 3 步：1 个 API Key 多开不同性格员工（已选 {selectedTemplateIds.length} 人）
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  勾选你想招募的新成员——之后在「AI 公司」页面还能随时一键克隆无限分身
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ROLE_TEMPLATES.map((tpl) => {
                  const checked = selectedTemplateIds.includes(tpl.id);
                  const pMeta = getPersonalityMeta(tpl.personality);
                  const mMeta = getModelArchetypeMeta(tpl.modelArchetype);
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => toggleTemplate(tpl.id)}
                      className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                        checked
                          ? 'bg-emerald-50/70 border-emerald-500 ring-1 ring-emerald-500'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 mt-0.5 ${
                          checked ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-900">
                            {pMeta.emoji} {tpl.name}
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${pMeta.chipClass}`}>
                            {pMeta.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          {tpl.role} · 3D {mMeta.label}
                        </p>
                        <p className="text-[10px] text-slate-400 mt-0.5 truncate">{tpl.tagline}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 3: Choose 3D Scene & First Group Chat Brief */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  第 4 步：挑一套 3D 工作室场景，写下首场创作议题
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  5 套独立 3D 建筑风格随时切换，每个人都有自己的工位、动作和表情
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {STUDIO_SCENE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedScene(tpl.id)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      selectedScene === tpl.id
                        ? 'border-[#2563EB] bg-blue-50/70 ring-1 ring-[#2563EB]'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0 border border-white shadow-xs"
                        style={{ backgroundColor: tpl.swatch }}
                      />
                      <span className="text-xs font-semibold text-slate-900">{tpl.name}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 line-clamp-2 leading-snug">
                      {tpl.tagline}
                    </p>
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  首场群聊创作目标（进入 3D 工作室后自动预填）
                </label>
                <textarea
                  rows={2}
                  value={starterPrompt}
                  onChange={(e) => setStarterPrompt(e.target.value)}
                  className="w-full p-3 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          )}

          {/* STEP 4: Stats, Knowledge & Multi-PC Launchpad */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="text-center space-y-1">
                <h3 className="inline-flex items-center justify-center gap-2 text-lg font-bold text-slate-900">
                  <span>一切就绪！你的 AI 公司即将开工</span>
                  <Rocket className="w-5 h-5 text-[#2563EB] shrink-0" />
                </h3>
                <p className="text-xs text-slate-500">
                  接下来在工作室里，你可以体验完整闭环：
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200 space-y-1.5">
                  <Play className="w-5 h-5 text-amber-700" />
                  <p className="text-xs font-bold text-slate-900">1. 看 3D 动作与表情</p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    实时看到每个角色正在思考、打字、发言还是端着咖啡摸鱼冒泡灵感，点「动作演练」可提前预览！
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-blue-50/80 border border-blue-200 space-y-1.5">
                  <BarChart3 className="w-5 h-5 text-blue-700" />
                  <p className="text-xs font-bold text-slate-900">2. 群聊汇总与贡献统计</p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    自动统计每人发言轮次、字数占比、估算 Token 和耗时，一键导出汇总到知识笔记库。
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 space-y-1.5">
                  <Cpu className="w-5 h-5 text-emerald-700" />
                  <p className="text-xs font-bold text-slate-900">3. 手机指挥多台电脑</p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    把便携版 exe 拷到其他电脑切为工作机模式，手机访问局域网地址即可远程派单与审批。
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => (step === 0 ? onClose(true) : setStep((s) => s - 1))}
            className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg"
          >
            {step > 0 && <ArrowLeft className="w-3.5 h-3.5" />}
            {step === 0 ? t('tour.skip') : t('tour.prev')}
          </button>

          <div className="flex items-center gap-2">
            {step === 0 && (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                {t('tour.start')}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {step === 1 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveCompanyNext()}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
              >
                {busy ? '保存中…' : '保存公司并招募员工'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleHireSelectedNext()}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
              >
                {busy ? '招募入职中…' : `一键招募 (${selectedTemplateIds.length}人) 并选场景`}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                onClick={() => setStep(4)}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                预览总结与多机能力
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {step === 4 && (
              <button
                type="button"
                onClick={handleFinishToStudio}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                进入 3D 群聊实战！
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

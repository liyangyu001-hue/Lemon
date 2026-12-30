export interface RuntimeSettings {
  GEMINI_API_KEY: string;
  GEMINI_MODEL: string;
  LEMON_CLUSTER_TOKEN: string;
  DEEPSEEK_API_KEY: string;
  DEEPSEEK_BASE_URL: string;
  OPENAI_API_KEY: string;
  OPENAI_BASE_URL: string;
  OPENROUTER_API_KEY: string;
  OLLAMA_BASE_URL: string;
  PUSH_WEBHOOK_URL: string;
  PUSH_DAILY_TIME: string;
  ACTION_WORKSPACE_DIR: string;
}

export interface RuntimeSettingsPatch {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  LEMON_CLUSTER_TOKEN?: string;
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_BASE_URL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENROUTER_API_KEY?: string;
  OLLAMA_BASE_URL?: string;
  PUSH_WEBHOOK_URL?: string;
  PUSH_DAILY_TIME?: string;
  ACTION_WORKSPACE_DIR?: string;
  clearKeys?: Array<keyof RuntimeSettings>;
}

export interface PublicSettingsView {
  configured: {
    GEMINI_API_KEY: boolean;
    DEEPSEEK_API_KEY: boolean;
    OPENAI_API_KEY: boolean;
    OPENROUTER_API_KEY: boolean;
    OLLAMA_BASE_URL: boolean;
    LEMON_CLUSTER_TOKEN: boolean;
    PUSH_WEBHOOK_URL: boolean;
  };
  masked: {
    GEMINI_API_KEY: string;
    DEEPSEEK_API_KEY: string;
    OPENAI_API_KEY: string;
    OPENROUTER_API_KEY: string;
    LEMON_CLUSTER_TOKEN: string;
    PUSH_WEBHOOK_URL: string;
  };
  geminiModel: string;
  ollamaBaseUrl: string;
  openaiBaseUrl: string;
  deepseekBaseUrl: string;
  pushDailyTime: string;
  actionWorkspaceDir: string;
  clusterTokenConfigured: boolean;
  clusterTokenPreview: string;
}

export const EMPTY_RUNTIME_SETTINGS: RuntimeSettings = {
  GEMINI_API_KEY: '',
  GEMINI_MODEL: 'gemini-helium',
  LEMON_CLUSTER_TOKEN: '',
  DEEPSEEK_API_KEY: '',
  DEEPSEEK_BASE_URL: 'https://api.deepseek.com/v1',
  OPENAI_API_KEY: '',
  OPENAI_BASE_URL: 'https://api.openai.com/v1',
  OPENROUTER_API_KEY: '',
  OLLAMA_BASE_URL: '',
  PUSH_WEBHOOK_URL: '',
  PUSH_DAILY_TIME: '',
  ACTION_WORKSPACE_DIR: '',
};

const SECRET_KEYS = new Set<keyof RuntimeSettings>([
  'GEMINI_API_KEY',
  'DEEPSEEK_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'LEMON_CLUSTER_TOKEN',
  'PUSH_WEBHOOK_URL',
]);

export function maskSecret(raw: string): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (value.length <= 8) return '••••';
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

export function mergeRuntimeSettings(
  current: Partial<RuntimeSettings>,
  patch: RuntimeSettingsPatch
): RuntimeSettings {
  const next: RuntimeSettings = {
    ...EMPTY_RUNTIME_SETTINGS,
    ...current,
  };

  const clearSet = new Set<keyof RuntimeSettings>(patch.clearKeys || []);
  for (const key of clearSet) {
    if (key in next) {
      next[key] = key === 'GEMINI_MODEL' ? 'gemini-helium' : '';
    }
  }

  const allKeys = Object.keys(EMPTY_RUNTIME_SETTINGS) as Array<keyof RuntimeSettings>;
  for (const key of allKeys) {
    const val = patch[key];
    if (typeof val !== 'string') continue;
    const cleaned = val.trim().slice(0, 500);
    if (SECRET_KEYS.has(key)) {
      if (cleaned.length > 0) {
        next[key] = cleaned;
      }
    } else {
      next[key] = cleaned;
    }
  }

  if (!next.GEMINI_MODEL) next.GEMINI_MODEL = 'gemini-helium';
  if (!next.DEEPSEEK_BASE_URL) next.DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';
  if (!next.OPENAI_BASE_URL) next.OPENAI_BASE_URL = 'https://api.openai.com/v1';

  return next;
}

export function buildPublicSettingsView(
  settings: Partial<RuntimeSettings>,
  envFallback: Partial<Record<keyof RuntimeSettings, string | undefined>> = {}
): PublicSettingsView {
  const pick = (key: keyof RuntimeSettings, defaultValue = ''): string => {
    const fromEnv = (envFallback[key] || '').trim();
    const fromFile = (settings[key] || '').trim();
    return fromFile || fromEnv || defaultValue;
  };

  const geminiKey = pick('GEMINI_API_KEY');
  const deepseekKey = pick('DEEPSEEK_API_KEY');
  const openaiKey = pick('OPENAI_API_KEY');
  const openrouterKey = pick('OPENROUTER_API_KEY');
  const clusterToken = pick('LEMON_CLUSTER_TOKEN');
  const ollamaBaseUrl = pick('OLLAMA_BASE_URL');
  const pushWebhookUrl = pick('PUSH_WEBHOOK_URL');

  return {
    configured: {
      GEMINI_API_KEY: Boolean(geminiKey),
      DEEPSEEK_API_KEY: Boolean(deepseekKey),
      OPENAI_API_KEY: Boolean(openaiKey),
      OPENROUTER_API_KEY: Boolean(openrouterKey),
      OLLAMA_BASE_URL: Boolean(ollamaBaseUrl),
      LEMON_CLUSTER_TOKEN: Boolean(clusterToken),
      PUSH_WEBHOOK_URL: Boolean(pushWebhookUrl),
    },
    masked: {
      GEMINI_API_KEY: maskSecret(geminiKey),
      DEEPSEEK_API_KEY: maskSecret(deepseekKey),
      OPENAI_API_KEY: maskSecret(openaiKey),
      OPENROUTER_API_KEY: maskSecret(openrouterKey),
      LEMON_CLUSTER_TOKEN: maskSecret(clusterToken),
      PUSH_WEBHOOK_URL: maskSecret(pushWebhookUrl),
    },
    geminiModel: pick('GEMINI_MODEL', 'gemini-helium'),
    ollamaBaseUrl,
    openaiBaseUrl: pick('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
    deepseekBaseUrl: pick('DEEPSEEK_BASE_URL', 'https://api.deepseek.com/v1'),
    pushDailyTime: pick('PUSH_DAILY_TIME'),
    actionWorkspaceDir: pick('ACTION_WORKSPACE_DIR'),
    clusterTokenConfigured: Boolean(clusterToken),
    clusterTokenPreview: maskSecret(clusterToken),
  };
}

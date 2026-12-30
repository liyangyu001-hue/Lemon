export type BrainProviderId = 'gemini' | 'deepseek' | 'openai' | 'openrouter' | 'ollama';

export interface BrainProviderDescriptor {
  id: BrainProviderId;
  name: string;
  defaultModel: string;
}

export const DEFAULT_PROVIDER_PRIORITY: BrainProviderId[] = [
  'gemini',
  'deepseek',
  'openai',
  'openrouter',
  'ollama',
];

export const BRAIN_PROVIDER_LABELS: Record<BrainProviderId, string> = {
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  ollama: 'Ollama 本地',
};

export interface BrainStatusSummary {
  ready: boolean;
  activeProviderId: BrainProviderId | null;
  activeProviderName: string;
  activeModel: string;
  configuredCount: number;
  configuredProviders: BrainProviderId[];
}

export function resolveProviderOrder(
  preferredId: string | undefined,
  configuredMap: Partial<Record<BrainProviderId, boolean>>
): BrainProviderId[] {
  const ordered: BrainProviderId[] = [];
  const normalized = (preferredId || '').trim().toLowerCase() as BrainProviderId;
  if (normalized && DEFAULT_PROVIDER_PRIORITY.includes(normalized) && configuredMap[normalized]) {
    ordered.push(normalized);
  }
  for (const id of DEFAULT_PROVIDER_PRIORITY) {
    if (configuredMap[id] && !ordered.includes(id)) {
      ordered.push(id);
    }
  }
  return ordered;
}

export function buildBrainStatusSummary(
  configuredMap: Partial<Record<BrainProviderId, boolean>>,
  defaultModels: Partial<Record<BrainProviderId, string>>,
  preferredId?: string
): BrainStatusSummary {
  const configuredProviders = resolveProviderOrder(preferredId, configuredMap);
  const activeProviderId = configuredProviders[0] ?? null;
  return {
    ready: activeProviderId !== null,
    activeProviderId,
    activeProviderName: activeProviderId ? BRAIN_PROVIDER_LABELS[activeProviderId] : '未配置密钥',
    activeModel: activeProviderId ? defaultModels[activeProviderId] || activeProviderId : '',
    configuredCount: configuredProviders.length,
    configuredProviders,
  };
}

export function extractJsonObject<T = Record<string, unknown>>(rawText: string): T | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const scanBalancedJson = (input: string): T | null => {
    const start = input.indexOf('{');
    if (start === -1) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < input.length; i += 1) {
      const ch = input[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const candidate = input.slice(start, i + 1);
          try {
            const parsed = JSON.parse(candidate) as T;
            if (parsed && typeof parsed === 'object') return parsed;
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  };

  let cleaned = rawText.trim();
  // Strip ONLY outer leading/trailing markdown code fences so nested ```python blocks inside JSON strings survive intact
  if (/^```(?:json)?\s*/i.test(cleaned) && /\s*```$/.test(cleaned)) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  // Try direct parse first
  try {
    const parsed = JSON.parse(cleaned) as T;
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Fall through to balanced brace scan
  }

  return scanBalancedJson(cleaned) || (cleaned !== rawText.trim() ? scanBalancedJson(rawText.trim()) : null);
}

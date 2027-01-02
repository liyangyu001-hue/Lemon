import type { AgentConfig } from '../types';

export type ParsedChatCommand =
  | { kind: 'council'; topic: string; prompt: string }
  | { kind: 'cluster_dispatch'; goal: string }
  | { kind: 'harness'; goal: string }
  | { kind: 'direct_agent'; agent: AgentConfig; cleanPrompt: string }
  | { kind: 'chat'; prompt: string };

const COUNCIL_PREFIX_RE =
  /^(?:\/圆桌\s*|@全体\s*|(?:\/council|@all)(?=[\s,，:：]|$)[,，:：]?\s*)([\s\S]*)$/i;
const CLUSTER_PREFIX_RE =
  /^(?:\/(?:集群|派发)\s*|\/(?:cluster|dispatch)(?=[\s,，:：]|$)[,，:：]?\s*)([\s\S]*)$/i;
const HARNESS_PREFIX_RE =
  /^(?:\/执行\s*|\/do(?=[\s,，:：]|$)[,，:：]?\s*)([\s\S]*)$/i;
const MENTION_PREFIX_RE = /^@([^\s@,，:：]+)\s*[,，:：]?\s*([\s\S]*)$/;
const MENTION_DELIM_RE = /^[\s,，:：]+\s*/;

const AGENT_ALIASES: Record<string, string[]> = {
  agent_chief: ['lemon', '柠檬', '总管', 'ceo', '首席参谋'],
  agent_cpo: ['peach', '桃子', '产品', 'cpo', '产品负责人'],
  agent_cto: ['blueberry', '蓝莓', '架构', '架构师', 'cto', '技术'],
  agent_ops: ['avocado', '牛油果', '运维', '运营', 'ops'],
};

function findAgentByToken(token: string, agents: AgentConfig[]): AgentConfig | undefined {
  const norm = token.trim().toLowerCase();
  if (!norm) return undefined;

  // Exact id or exact name match first
  const exact = agents.find(
    (a) => a.id.toLowerCase() === norm || a.name.toLowerCase() === norm
  );
  if (exact) return exact;

  // Alias match for built-in fruit agents
  for (const [agentId, aliases] of Object.entries(AGENT_ALIASES)) {
    if (aliases.includes(norm)) {
      const matched = agents.find((a) => a.id === agentId);
      if (matched) return matched;
    }
  }

  // Safe prefix match only when token length >= 2 (avoid accidental single-char hijack)
  if (norm.length >= 2) {
    return agents.find((a) => a.name.toLowerCase().startsWith(norm));
  }
  return undefined;
}

function matchMentionWithRoster(
  trimmed: string,
  agents: AgentConfig[]
): { agent: AgentConfig; cleanPrompt: string } | null {
  if (!trimmed.startsWith('@')) return null;
  const afterAt = trimmed.slice(1);
  const afterAtLower = afterAt.toLowerCase();

  // 1. Match full agent names/ids (including names containing spaces) longest-first
  const sortedCandidates = [...agents]
    .filter((a) => a.name.trim().length > 0 || a.id.trim().length > 0)
    .sort((a, b) => b.name.length - a.name.length);

  for (const agent of sortedCandidates) {
    const keys = [agent.name.trim(), agent.id.trim()].filter(Boolean);
    for (const key of keys) {
      const keyLower = key.toLowerCase();
      if (!afterAtLower.startsWith(keyLower)) continue;
      const tail = afterAt.slice(key.length);
      if (tail.trim().length === 0) {
        // Exact full name/id matched with no prompt body; do not let a shorter prefix hijack it.
        return null;
      }
      const delimMatch = tail.match(MENTION_DELIM_RE);
      if (!delimMatch) continue;
      const rest = tail.slice(delimMatch[0].length).trim();
      if (rest) {
        return { agent, cleanPrompt: rest };
      }
      return null;
    }
  }

  // 2. Fallback to single-token alias / prefix lookup
  const mentionMatch = trimmed.match(MENTION_PREFIX_RE);
  if (mentionMatch) {
    const token = mentionMatch[1];
    const rest = mentionMatch[2].trim();
    const matchedAgent = findAgentByToken(token, agents);
    if (matchedAgent && rest) {
      return { agent: matchedAgent, cleanPrompt: rest };
    }
  }

  return null;
}

export function parseChatCommand(rawInput: string, agents: AgentConfig[]): ParsedChatCommand {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { kind: 'chat', prompt: '' };
  }

  // 1. Council / All-Hands Roundtable
  const councilMatch = trimmed.match(COUNCIL_PREFIX_RE);
  if (councilMatch) {
    const body = councilMatch[1].trim();
    if (body) {
      return {
        kind: 'council',
        topic: body.slice(0, 48),
        prompt: body,
      };
    }
    return { kind: 'chat', prompt: trimmed };
  }

  // 2. LAN Cluster Dispatch
  const clusterMatch = trimmed.match(CLUSTER_PREFIX_RE);
  if (clusterMatch) {
    const goal = clusterMatch[1].trim();
    if (goal) {
      return {
        kind: 'cluster_dispatch',
        goal: goal.slice(0, 500),
      };
    }
    return { kind: 'chat', prompt: trimmed };
  }

  // 2.5 Autonomous Harness Execution (/do or /执行)
  const harnessMatch = trimmed.match(HARNESS_PREFIX_RE);
  if (harnessMatch) {
    const goal = harnessMatch[1].trim();
    if (goal) {
      return {
        kind: 'harness',
        goal: goal.slice(0, 800),
      };
    }
    return { kind: 'chat', prompt: trimmed };
  }

  // 3. Direct @Agent Mention (whitelisted against provided agents; falls back to chat safely)
  const mention = matchMentionWithRoster(trimmed, agents);
  if (mention) {
    return {
      kind: 'direct_agent',
      agent: mention.agent,
      cleanPrompt: mention.cleanPrompt,
    };
  }

  // 4. Default personal assistant chat
  return { kind: 'chat', prompt: trimmed };
}

import type { AgentConfig } from '../types';

export type ParsedChatCommand =
  | { kind: 'council'; topic: string; prompt: string }
  | { kind: 'cluster_dispatch'; goal: string }
  | { kind: 'direct_agent'; agent: AgentConfig; cleanPrompt: string }
  | { kind: 'chat'; prompt: string };

const COUNCIL_PREFIX_RE = /^(?:\/圆桌|\/council|@全体|@all)\s*([\s\S]*)$/i;
const CLUSTER_PREFIX_RE = /^(?:\/集群|\/派发|\/cluster|\/dispatch)\s*([\s\S]*)$/i;
const MENTION_PREFIX_RE = /^@([^\s@,，:：]+)\s*([\s\S]*)$/;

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

  // 3. Direct @Agent Mention (whitelisted against provided agents; falls back to chat safely)
  const mentionMatch = trimmed.match(MENTION_PREFIX_RE);
  if (mentionMatch) {
    const token = mentionMatch[1];
    const rest = mentionMatch[2].trim();
    const matchedAgent = findAgentByToken(token, agents);
    if (matchedAgent && rest) {
      return {
        kind: 'direct_agent',
        agent: matchedAgent,
        cleanPrompt: rest,
      };
    }
  }

  // 4. Default personal assistant chat
  return { kind: 'chat', prompt: trimmed };
}

// Cross-tool memory & skills sharing via standard MCP tools + .cursorrules / CLAUDE.md / JSON export

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOL_DEFINITIONS: McpToolDef[] = [
  {
    name: 'lemon_search_memories',
    description: 'Search long-term memories across Lemon AI Studio fruit agents.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword filter' },
        agentId: { type: 'string', description: 'Optional specific agent ID' },
        limit: { type: 'number', description: 'Max memories to return (default 10)' },
      },
    },
  },
  {
    name: 'lemon_list_skills',
    description: 'List enabled reusable skills stored in Lemon AI Studio agent workspaces.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Optional specific agent ID' },
      },
    },
  },
  {
    name: 'lemon_add_memory',
    description: 'Persist a new long-term memory into a Lemon agent workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Target agent ID (default agent_chief)' },
        title: { type: 'string', description: 'Short memory title' },
        content: { type: 'string', description: 'Detailed fact, lesson, or decision' },
        category: {
          type: 'string',
          enum: ['fact', 'preference', 'decision', 'lesson'],
          description: 'Memory category',
        },
        pinned: { type: 'boolean', description: 'Pin for priority prompt injection' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'lemon_list_opportunities',
    description: 'List tracked public coding bounties and forum finds from Lemon Explore & Earn Radar.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional status filter (discovered|pitched|in_progress|earned|skipped)' },
        limit: { type: 'number', description: 'Max items to return (default 15)' },
      },
    },
  },
];

export interface ExportableAgentSpace {
  agentId: string;
  name: string;
  role: string;
  memories: Array<{
    title: string;
    content: string;
    category: string;
    pinned?: boolean;
  }>;
  skills: Array<{
    name: string;
    trigger: string;
    instructions: string;
    enabled: boolean;
  }>;
}

export type ExternalRulesFormat = 'cursorrules' | 'claudemd' | 'json';

export function buildExternalRulesExport(params: {
  companyName: string;
  spaces: ExportableAgentSpace[];
  format: ExternalRulesFormat;
}): { filename: string; mimeType: string; content: string } {
  const company = params.companyName || 'Lemon AI Studio';
  const spaces = Array.isArray(params.spaces) ? params.spaces : [];

  if (params.format === 'json') {
    const payload = {
      schema: 'lemon.mcp-memory-export.v1',
      companyName: company,
      exportedAt: new Date().toISOString(),
      agents: spaces.map((s) => ({
        agentId: s.agentId,
        name: s.name,
        role: s.role,
        memories: s.memories,
        skills: s.skills.filter((sk) => sk.enabled),
      })),
    };
    return {
      filename: 'lemon-memory-export.json',
      mimeType: 'application/json; charset=utf-8',
      content: JSON.stringify(payload, null, 2),
    };
  }

  const lines: string[] = [];
  if (params.format === 'cursorrules') {
    lines.push(`# ${company} — Lemon Shared Memories & Skills (.cursorrules)`);
    lines.push('# Auto-exported from Lemon AI Studio so Cursor / Windsurf share the same context.');
  } else {
    lines.push(`# CLAUDE.md — ${company} (Lemon Shared Brain)`);
    lines.push('');
    lines.push('> Auto-exported from Lemon AI Studio. Read these team memories and skills before making decisions.');
  }
  lines.push('');

  for (const space of spaces) {
    const enabledSkills = space.skills.filter((sk) => sk.enabled);
    if (space.memories.length === 0 && enabledSkills.length === 0) continue;

    lines.push(`## ${space.name} (${space.role})`);
    lines.push('');

    if (space.memories.length > 0) {
      lines.push('### Persistent Memories');
      const ordered = [...space.memories].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
      for (const m of ordered.slice(0, 15)) {
        const prefix = m.pinned ? '[PIN] ' : '';
        lines.push(`- ${prefix}**${m.title}** (${m.category}): ${m.content.replace(/\s+/g, ' ').trim().slice(0, 320)}`);
      }
      lines.push('');
    }

    if (enabledSkills.length > 0) {
      lines.push('### Reusable Skills');
      for (const sk of enabledSkills.slice(0, 12)) {
        lines.push(`- **${sk.name}** (trigger: \`${sk.trigger}\`): ${sk.instructions.replace(/\s+/g, ' ').trim().slice(0, 360)}`);
      }
      lines.push('');
    }
  }

  if (lines.length <= 4) {
    lines.push('- No memories or enabled skills stored yet. Save insights in Lemon to sync them here.');
  }

  return params.format === 'cursorrules'
    ? {
        filename: '.cursorrules',
        mimeType: 'text/plain; charset=utf-8',
        content: lines.join('\n').trim() + '\n',
      }
    : {
        filename: 'CLAUDE.md',
        mimeType: 'text/markdown; charset=utf-8',
        content: lines.join('\n').trim() + '\n',
      };
}

export function buildMcpClientConfigSnippet(baseUrl: string, tokenHint?: string): string {
  const cleanUrl = String(baseUrl || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const endpoint = `${cleanUrl}/api/mcp`;
  const config: Record<string, unknown> = {
    mcpServers: {
      'lemon-brain': {
        url: endpoint,
        ...(tokenHint
          ? {
              headers: {
                'X-Lemon-Token': tokenHint,
              },
            }
          : {}),
      },
    },
  };
  return JSON.stringify(config, null, 2);
}

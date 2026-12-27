import capabilitiesData from '../config/capabilities.json' with { type: 'json' };
import type { AgentConfig, WorkspaceTab } from '../types';
import type { ParsedChatCommand } from './chatCommandLogic';

export type CapabilityGroupId = 'roles' | 'council' | 'cluster' | 'memory';

export interface CapabilityGroupDef {
  id: CapabilityGroupId;
  label: string;
  shortLabel: string;
  description: string;
  accent: string;
}

export interface CapabilityEntry {
  id: string;
  group: CapabilityGroupId;
  title: string;
  description: string;
  commandPrefix: string;
  commandKind: ParsedChatCommand['kind'];
  examplePrompt: string;
  badge: string;
  targetTab: WorkspaceTab;
  requiresApproval: boolean;
}

export interface OnboardingStepDef {
  id: string;
  stepLabel: string;
  title: string;
  description: string;
  prompt: string;
  badge: string;
}

export interface CapabilityManifest {
  version: string;
  groups: CapabilityGroupDef[];
  capabilities: CapabilityEntry[];
  onboardingSteps: OnboardingStepDef[];
}

export interface QuickComposerChip {
  id: string;
  label: string;
  prefix: string;
  group: CapabilityGroupId;
  badge?: string;
}

const MANIFEST = capabilitiesData as CapabilityManifest;

export function getCapabilityManifest(): CapabilityManifest {
  return MANIFEST;
}

export function getCapabilityGroups(): CapabilityGroupDef[] {
  return MANIFEST.groups;
}

export function getCapabilitiesByGroup(group: CapabilityGroupId): CapabilityEntry[] {
  return MANIFEST.capabilities.filter((cap) => cap.group === group);
}

export function getOnboardingSteps(): OnboardingStepDef[] {
  return MANIFEST.onboardingSteps;
}

/**
 * Single source of truth for composer / palette quick chips so
 * ChatHubView, CommandPalette, and any future surface never drift.
 */
export function getQuickComposerChips(agents: Pick<AgentConfig, 'id' | 'name'>[]): QuickComposerChip[] {
  const chips: QuickComposerChip[] = [];
  for (const cap of MANIFEST.capabilities) {
    if (cap.commandKind === 'council' && cap.commandPrefix) {
      chips.push({
        id: cap.id,
        label: cap.commandPrefix.trim(),
        prefix: cap.commandPrefix,
        group: cap.group,
        badge: cap.badge,
      });
    } else if (cap.commandKind === 'cluster_dispatch' && cap.commandPrefix) {
      chips.push({
        id: cap.id,
        label: cap.commandPrefix.trim(),
        prefix: cap.commandPrefix,
        group: cap.group,
        badge: cap.badge,
      });
    }
  }
  for (const ag of agents.slice(0, 4)) {
    chips.push({
      id: `chip_agent_${ag.id}`,
      label: `@${ag.name}`,
      prefix: `@${ag.name} `,
      group: 'roles',
    });
  }
  return chips;
}

export function validateCommandAgainstCapabilities(
  kind: ParsedChatCommand['kind']
): { registered: boolean; requiresApproval: boolean; capabilityId: string | null } {
  const match = MANIFEST.capabilities.find((c) => c.commandKind === kind);
  if (!match) {
    return { registered: false, requiresApproval: false, capabilityId: null };
  }
  return {
    registered: true,
    requiresApproval: match.requiresApproval,
    capabilityId: match.id,
  };
}

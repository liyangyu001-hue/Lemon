import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCapabilitiesByGroup,
  getCapabilityGroups,
  getCapabilityManifest,
  getOnboardingSteps,
  getQuickComposerChips,
  validateCommandAgainstCapabilities,
} from './capabilitiesLogic.ts';

test('capability manifest defines all 4 core groups and 3 onboarding steps', () => {
  const manifest = getCapabilityManifest();
  assert.ok(manifest.version.length > 0);
  const groupIds = getCapabilityGroups().map((g) => g.id);
  assert.deepEqual(groupIds, ['roles', 'council', 'cluster', 'memory']);
  assert.equal(getOnboardingSteps().length, 3);
  for (const gid of groupIds) {
    assert.ok(getCapabilitiesByGroup(gid).length >= 1, `group ${gid} should have entries`);
  }
});

test('getQuickComposerChips produces unified council, cluster, and role chips with zero duplicates', () => {
  const chips = getQuickComposerChips([
    { id: 'agent_chief', name: 'Lemon' },
    { id: 'agent_cto', name: 'Blueberry' },
  ]);
  const labels = chips.map((c) => c.label);
  assert.ok(labels.includes('/圆桌'));
  assert.ok(labels.includes('/集群'));
  assert.ok(labels.includes('@Lemon'));
  assert.ok(labels.includes('@Blueberry'));
  assert.equal(new Set(labels).size, labels.length);
});

test('validateCommandAgainstCapabilities enforces approval gate on cluster commands', () => {
  const clusterCheck = validateCommandAgainstCapabilities('cluster_dispatch');
  assert.equal(clusterCheck.registered, true);
  assert.equal(clusterCheck.requiresApproval, true);

  const roleCheck = validateCommandAgainstCapabilities('direct_agent');
  assert.equal(roleCheck.registered, true);
  assert.equal(roleCheck.requiresApproval, false);

  const councilCheck = validateCommandAgainstCapabilities('council');
  assert.equal(councilCheck.registered, true);
  assert.equal(councilCheck.requiresApproval, false);
});

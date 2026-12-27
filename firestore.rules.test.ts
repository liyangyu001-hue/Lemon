import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number }> }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

test('firestore.rules begins with rules_version 2 and global default-deny catch-all', () => {
  assert.match(rulesText, /^rules_version = '2';/);
  assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('firestore.rules covers every collection declared in firebase-blueprint.json', () => {
  const expectedMatchBlocks = [
    'match /users/{userId}',
    'match /notes/{noteId}',
    'match /events/{eventId}',
    'match /agents/{agentId}',
    'match /tasks/{taskId}',
    'match /workflows/{workflowId}',
    'match /coworkSessions/{sessionId}',
  ];
  for (const block of expectedMatchBlocks) {
    assert.ok(rulesText.includes(block), `Missing rule block for ${block}`);
  }
  assert.equal(Object.keys(blueprint.firestore).length, expectedMatchBlocks.length);
});

test('Dirty Dozen security gates exist in firestore.rules', () => {
  // Email verification gate
  assert.ok(rulesText.includes('request.auth.token.email_verified == true'));
  // Path variable hardening
  assert.ok(rulesText.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
  // Strict server timestamps
  assert.ok(rulesText.includes('incoming().createdAt == request.time'));
  assert.ok(rulesText.includes('incoming().updatedAt == request.time'));
  // Immutable ownerId & createdAt
  assert.ok(rulesText.includes('incoming().ownerId == existing().ownerId'));
  assert.ok(rulesText.includes('incoming().createdAt == existing().createdAt'));
  // Terminal state locking
  assert.ok(rulesText.includes("existing().status != 'archived'"));
  // Secure list queries without blanket isSignedIn()
  assert.ok(!rulesText.includes('allow list: if isSignedIn();'));
  assert.ok(rulesText.includes('resource.data.ownerId == request.auth.uid'));
  // No shadow fields (hasOnly)
  assert.ok(rulesText.includes('affectedKeys().hasOnly'));
});

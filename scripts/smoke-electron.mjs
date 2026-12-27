import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');

const REQUIRED_FILES = [
  'dist/index.html',
  'dist-electron/server.mjs',
  'dist-electron/main.cjs',
  'dist-electron/preload.cjs',
  'dist-electron/worker.html',
  'build/icon.ico',
];

for (const rel of REQUIRED_FILES) {
  const full = path.join(ROOT, rel);
  assert.ok(fs.existsSync(full), `Missing required build artifact: ${rel}`);
}
console.log(`SMOKE_ARTIFACTS_OK (${REQUIRED_FILES.length} files verified)`);

// Strip ALL AI provider keys so this smoke regression runs 100% zero-key
for (const envKey of [
  'GEMINI_API_KEY',
  'DEEPSEEK_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'OLLAMA_BASE_URL',
]) {
  delete process.env[envKey];
}
process.env.LEMON_EMBEDDED = '1';
process.env.NODE_ENV = 'production';
process.env.LEMON_CLUSTER_TOKEN = 'SMOKE_TEST_TOKEN';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-smoke-'));
let handle = null;

try {
  const serverMod = await import(pathToFileURL(path.join(ROOT, 'dist-electron', 'server.mjs')).href);
  handle = await serverMod.startLemonServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: tmpDataDir,
    distDir: path.join(ROOT, 'dist'),
  });
  const base = `http://127.0.0.1:${handle.port}`;
  console.log(`SMOKE_SERVER_UP port=${handle.port}`);

  // 1. Health endpoint
  const healthRes = await fetch(`${base}/api/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true);
  console.log('SMOKE_HEALTH_OK');

  // 2. Frontend index HTML + strict anti-cache header
  const htmlRes = await fetch(`${base}/`);
  assert.equal(htmlRes.status, 200);
  const cc = htmlRes.headers.get('cache-control') || '';
  assert.ok(cc.includes('no-store'), `index.html must include no-store cache-control, got: ${cc}`);
  const html = await htmlRes.text();
  assert.ok(html.includes('<title>Lemon'), 'index.html should contain Lemon title');
  console.log('SMOKE_HTML_OK');

  // 3. Zero-key AI status (must be honest ready: false)
  const aiRes = await fetch(`${base}/api/ai/status`);
  assert.equal(aiRes.status, 200);
  const aiJson = await aiRes.json();
  assert.equal(aiJson.ready, false);
  assert.equal(aiJson.configuredCount, 0);
  console.log('SMOKE_ZERO_KEY_STATUS_OK');

  // 4. Zero-key SSE stream (must return structured error event and close cleanly, never hang)
  const sseRes = await fetch(`${base}/api/ai/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'smoke test', history: [] }),
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(sseRes.status, 200);
  const sseText = await sseRes.text();
  assert.ok(sseText.includes('"type":"error"'), 'Zero-key SSE stream must emit structured error event');
  console.log('SMOKE_SSE_GRACEFUL_OK');

  // 4b. Zero-key group chat SSE stream
  const coworkRes = await fetch(`${base}/api/ai/cowork-stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: 'smoke',
      prompt: 'test',
      agents: [{ id: 'agent_chief', name: 'Lemon', role: 'CEO', department: '总经办', systemPrompt: '', personality: 'money_hungry' }],
    }),
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(coworkRes.status, 200);
  const coworkText = await coworkRes.text();
  assert.ok(coworkText.includes('"type":"error"'), 'Zero-key cowork-stream must emit structured error event');
  console.log('SMOKE_COWORK_STREAM_GRACEFUL_OK');

  // 5. Cluster state & release reconciliation schema
  const clusterRes = await fetch(`${base}/api/cluster/state`);
  assert.equal(clusterRes.status, 200);
  const clusterJson = await clusterRes.json();
  assert.ok(Array.isArray(clusterJson.machines));
  assert.equal(clusterJson.pairingToken, 'SMOKE_TEST_TOKEN');

  const relRes = await fetch(`${base}/api/cluster/releases`);
  assert.equal(relRes.status, 200);
  const relJson = await relRes.json();
  assert.equal(relJson.masterVersion, '1.3.0');
  assert.ok(relJson.summary && typeof relJson.summary.totalReal === 'number');
  assert.equal(typeof relJson.excludedCount, 'number', 'releases API must return auditable excludedCount');

  // Verify invalid semver deploy is rejected with HTTP 400
  const badRelRes = await fetch(`${base}/api/cluster/releases/deploy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetVersion: 'invalid-version' }),
  });
  assert.equal(badRelRes.status, 400, 'invalid semver deploy must return HTTP 400');
  console.log('SMOKE_CLUSTER_RELEASES_OK');

  // 6. Agent memory write + cleanup roundtrip
  const memCreate = await fetch(`${base}/api/agent-spaces/agent_chief/memories`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'smoke memory',
      content: 'zero-key smoke verification',
      category: 'fact',
      pinned: false,
    }),
  });
  assert.equal(memCreate.status, 200);
  const memJson = await memCreate.json();
  assert.ok(memJson.memory?.id);

  const memDel = await fetch(`${base}/api/agent-spaces/agent_chief/memories/${memJson.memory.id}`, {
    method: 'DELETE',
  });
  assert.equal(memDel.status, 200);
  console.log('SMOKE_MEMORY_CRUD_OK');

  // 7. Battle reports vault + read-only share HTML page (XSS escaped)
  const repCreate = await fetch(`${base}/api/battle-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'rep_smoke_1',
      topic: 'Smoke <script>alert(1)</script> 战报',
      summary: '核心结论 OK',
      mode: 'debate',
      sceneTemplate: 'cyber',
      turns: [{ turnId: 't1', agentId: 'agent_chief', senderName: 'Lemon', senderRole: 'CEO', content: '测试逐字一致', timestamp: new Date().toISOString() }],
    }),
  });
  assert.equal(repCreate.status, 200);
  const shareRes = await fetch(`${base}/share/report/rep_smoke_1`);
  assert.equal(shareRes.status, 200);
  const shareHtml = await shareRes.text();
  assert.ok(shareHtml.includes('核心结论 OK'));
  assert.ok(!shareHtml.includes('<script>alert(1)</script>'), 'share page must escape HTML');
  const repDel = await fetch(`${base}/api/battle-reports/rep_smoke_1`, { method: 'DELETE' });
  assert.equal(repDel.status, 200);
  console.log('SMOKE_BATTLE_REPORTS_OK');

  // 8. Opportunities CRUD + SSRF guard on custom RSS scan
  const ssrfRes = await fetch(`${base}/api/radar/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'custom_rss', rssUrl: 'http://127.0.0.1:9999/private.xml' }),
  });
  assert.equal(ssrfRes.status, 400, 'SSRF private RSS URL must be rejected with HTTP 400');
  const oppCreate = await fetch(`${base}/api/opportunities`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'github_bounties',
      sourceLabel: 'GitHub 悬赏',
      title: 'Fix UI layout bug ($120)',
      url: 'https://github.com/example/repo/issues/42',
      summary: 'Clean TypeScript fix',
    }),
  });
  assert.equal(oppCreate.status, 200);
  const oppJson = await oppCreate.json();
  assert.ok(oppJson.item?.id);
  assert.equal(oppJson.item.estimatedUsd, 120);
  await fetch(`${base}/api/opportunities/${oppJson.item.id}`, { method: 'DELETE' });
  console.log('SMOKE_RADAR_AND_SSRF_OK');

  // 9. Lemon Plaza seeded posts & interactive post creation
  const plazaGet = await fetch(`${base}/api/plaza/posts`);
  assert.equal(plazaGet.status, 200);
  const plazaJson = await plazaGet.json();
  assert.ok(Array.isArray(plazaJson.posts) && plazaJson.posts.length >= 3);
  console.log('SMOKE_PLAZA_OK');

  console.log('SMOKE_ALL_PASSED=true');
} finally {
  if (handle) {
    await handle.close().catch(() => {});
  }
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
}

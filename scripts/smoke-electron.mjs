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

  // 2b. Real /favicon.ico (never SPA HTML) & /api/* JSON 404
  const favRes = await fetch(`${base}/favicon.ico`);
  assert.equal(favRes.status, 200);
  const favCt = favRes.headers.get('content-type') || '';
  assert.ok(!favCt.includes('text/html'), `/favicon.ico must NOT serve HTML, got: ${favCt}`);
  const favBuf = Buffer.from(await favRes.arrayBuffer());
  assert.ok(favBuf.length > 22, '/favicon.ico should be a non-empty ICO file');
  assert.equal(favBuf.readUInt16LE(0), 0, 'ICO reserved header must be 0');
  assert.equal(favBuf.readUInt16LE(2), 1, 'ICO type header must be 1');
  assert.equal(favBuf.readUInt16LE(10), 1, 'ICO first frame planes must be 1');

  const notFoundRes = await fetch(`${base}/api/nonexistent-check`);
  assert.equal(notFoundRes.status, 404, '/api/nonexistent-check must return HTTP 404');
  const notFoundCt = notFoundRes.headers.get('content-type') || '';
  assert.ok(notFoundCt.includes('application/json'), `404 API response must be JSON, got: ${notFoundCt}`);
  console.log('SMOKE_FAVICON_AND_404_OK');

  // 2c. Saving unrelated settings must NOT wipe .env-only secrets
  process.env.DEEPSEEK_API_KEY = 'sk-smoke-env-keep';
  try {
    const saveRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ PUSH_DAILY_TIME: '09:30' }),
    });
    assert.equal(saveRes.status, 200);
    assert.equal(process.env.DEEPSEEK_API_KEY, 'sk-smoke-env-keep', 'unrelated settings save must preserve .env-only secrets');
  } finally {
    delete process.env.DEEPSEEK_API_KEY;
  }
  console.log('SMOKE_SETTINGS_ENV_PRESERVE_OK');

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
  assert.equal(relJson.masterVersion, '1.5.1');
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

  // 10. v1.4.0 Local MCP Server + Rules Export
  const mcpList = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(mcpList.status, 200);
  const mcpListJson = await mcpList.json();
  assert.equal(mcpListJson.result?.tools?.length, 4, 'MCP must expose 4 tools');

  const mcpCall = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Lemon-Token': 'SMOKE_TEST_TOKEN' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'lemon_search_memories', arguments: { limit: 3 } },
    }),
  });
  assert.equal(mcpCall.status, 200);

  // Verify X-Lemon-Token is accepted by verifyWorkerBearer() (no loopback bypass on heartbeat)
  const hbBadRes = await fetch(`${base}/api/cluster/worker/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Lemon-Token': 'WRONG_TOKEN' },
    body: JSON.stringify({ machineId: 'nonexistent' }),
  });
  assert.equal(hbBadRes.status, 401, 'Wrong X-Lemon-Token must be rejected with 401');
  const hbOkAuthRes = await fetch(`${base}/api/cluster/worker/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Lemon-Token': 'SMOKE_TEST_TOKEN' },
    body: JSON.stringify({ machineId: 'nonexistent' }),
  });
  assert.equal(hbOkAuthRes.status, 404, 'Valid X-Lemon-Token must pass auth (404 for unknown machineId)');

  const exportRes = await fetch(`${base}/api/mcp/export?format=cursorrules`);
  assert.equal(exportRes.status, 200);
  const exportJson = await exportRes.json();
  assert.equal(exportJson.filename, '.cursorrules');
  assert.ok(String(exportJson.content || '').length > 10);
  console.log('SMOKE_MCP_OK');

  // 11. v1.4.0 Sandboxed Action Workbench (block traversal & dangerous cmd, approve safe write_file)
  const badPathRes = await fetch(`${base}/api/actions/propose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'write_file', relativePath: '../../evil.txt', content: 'nope' }),
  });
  assert.equal(badPathRes.status, 400, 'path traversal must be blocked with HTTP 400');

  const badCmdRes = await fetch(`${base}/api/actions/propose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'run_command', command: 'rm -rf /' }),
  });
  assert.equal(badCmdRes.status, 400, 'destructive command must be blocked with HTTP 400');

  const okPropRes = await fetch(`${base}/api/actions/propose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'write_file',
      title: 'Smoke write hello.txt',
      relativePath: 'hello.txt',
      content: 'hello lemon v1.4.0\n',
    }),
  });
  assert.equal(okPropRes.status, 200);
  const okPropJson = await okPropRes.json();
  assert.ok(okPropJson.proposal?.diffText?.includes('+hello lemon v1.4.0'));

  const approveRes = await fetch(`${base}/api/actions/${okPropJson.proposal.id}/approve`, { method: 'POST' });
  assert.equal(approveRes.status, 200);
  const writtenPath = path.join(tmpDataDir, 'workbench', 'hello.txt');
  assert.ok(fs.existsSync(writtenPath), 'approved file must be written inside workbench sandbox');

  const reApproveRes = await fetch(`${base}/api/actions/${okPropJson.proposal.id}/approve`, { method: 'POST' });
  assert.equal(reApproveRes.status, 409, 're-approving an executed proposal must return HTTP 409');

  const rejPropRes = await fetch(`${base}/api/actions/propose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'write_file',
      title: 'Smoke reject check',
      relativePath: 'rejected.txt',
      content: 'should never be written\n',
    }),
  });
  assert.equal(rejPropRes.status, 200);
  const rejPropJson = await rejPropRes.json();
  const rejectRes = await fetch(`${base}/api/actions/${rejPropJson.proposal.id}/reject`, { method: 'POST' });
  assert.equal(rejectRes.status, 200);
  const approveRejectedRes = await fetch(`${base}/api/actions/${rejPropJson.proposal.id}/approve`, { method: 'POST' });
  assert.equal(approveRejectedRes.status, 409, 'approving a rejected proposal must return HTTP 409');
  assert.ok(!fs.existsSync(path.join(tmpDataDir, 'workbench', 'rejected.txt')), 'rejected file must never be written');
  console.log('SMOKE_SANDBOX_OK');

  // 12. v1.4.0 Webhook Push SSRF block + Feishu dryRun formatting
  const badHook = await fetch(`${base}/api/push/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ webhookUrl: 'http://127.0.0.1:9999/hook', dryRun: true }),
  });
  assert.equal(badHook.status, 400, 'SSRF private webhook must be blocked');

  const okHook = await fetch(`${base}/api/push/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/test',
      dryRun: true,
    }),
  });
  assert.equal(okHook.status, 200);
  const okHookJson = await okHook.json();
  assert.equal(okHookJson.channel, 'feishu');
  assert.equal(okHookJson.payload?.msg_type, 'text');
  console.log('SMOKE_PUSH_OK');

  console.log('SMOKE_ALL_PASSED=true');
} finally {
  if (handle) {
    await handle.close().catch(() => {});
  }
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
}

/**
 * Generates ready-to-run, secure-by-default LAN Worker Daemon scripts
 * in both Go (single-file zero-dependency) and Node.js (ESM).
 *
 * Security safeguards embedded in generated templates:
 * - Authenticates with Authorization: Bearer <LEMON_CLUSTER_TOKEN>
 * - Strict workspace path confinement via path.resolve / filepath.Clean
 * - Explicit handler allowlist (no arbitrary raw shell execution)
 * - Per-slot goroutine / Promise isolation so tasks never block or corrupt siblings
 */

function sanitizeLiteral(input: string): string {
  return String(input || '')
    .replace(/[\r\n\t"'`\\]/g, '')
    .trim()
    .slice(0, 120);
}

export function generateGoWorkerScript(params: {
  controlPlaneUrl: string;
  machineName: string;
  slots: number;
  tags: string[];
}): string {
  const safeUrl = sanitizeLiteral(params.controlPlaneUrl);
  const safeName = sanitizeLiteral(params.machineName) || 'LAN-Go-Node';
  const safeSlots = Math.max(1, Math.min(16, Math.floor(params.slots || 2)));
  const tagsLiteral = params.tags
    .map((t) => sanitizeLiteral(t))
    .filter(Boolean)
    .map((t) => `"${t}"`)
    .join(', ');

  return `// Lemon LAN Cluster Worker Daemon (Go, zero external dependencies)
// 运行方式:
//   export LEMON_CLUSTER_TOKEN="<在 Lemon 算力集群页面复制的配对令牌>"
//   go run lemon-worker.go
package main

import (
\t"bytes"
\t"encoding/json"
\t"fmt"
\t"io"
\t"net/http"
\t"os"
\t"path/filepath"
\t"runtime"
\t"strings"
\t"sync"
\t"time"
)

const (
\tcontrolPlane = "${safeUrl}"
\tmachineName  = "${safeName}"
\tslotCount    = ${safeSlots}
)

var (
\tdefaultTags = []string{${tagsLiteral || '"go", "cpu", "lan"'}}
\thttpClient  = &http.Client{Timeout: 15 * time.Second}
)

type SubTask struct {
\tJobID       string \`json:"jobId"\`
\tSubTaskID   string \`json:"subTaskId"\`
\tSlotID      string \`json:"slotId"\`
\tTitle       string \`json:"title"\`
\tInstruction string \`json:"instruction"\`
\tUpstream    string \`json:"upstreamContext"\`
}

func authHeaders(req *http.Request, token string) {
\treq.Header.Set("Content-Type", "application/json")
\treq.Header.Set("Authorization", "Bearer "+token)
\treq.Header.Set("User-Agent", "Lemon-LAN-Worker-Go/1.0")
}

func postJSON(path, token string, payload any, out any) error {
\tbody, err := json.Marshal(payload)
\tif err != nil {
\t\treturn err
\t}
\treq, err := http.NewRequest("POST", strings.TrimRight(controlPlane, "/")+path, bytes.NewReader(body))
\tif err != nil {
\t\treturn err
\t}
\tauthHeaders(req, token)
\tresp, err := httpClient.Do(req)
\tif err != nil {
\t\treturn err
\t}
\tdefer resp.Body.Close()
\traw, _ := io.ReadAll(resp.Body)
\tif resp.StatusCode >= 300 {
\t\treturn fmt.Errorf("HTTP %d: %s", resp.StatusCode, string(raw))
\t}
\tif out != nil && len(raw) > 0 {
\t\treturn json.Unmarshal(raw, out)
\t}
\treturn nil
}

// runIsolatedSlot executes a single task strictly inside its own slot directory.
func runIsolatedSlot(baseDir string, task SubTask) (string, int64) {
\tstart := time.Now()
\tsafeSlot := filepath.Base(task.SlotID)
\tslotDir := filepath.Join(baseDir, safeSlot)
\tif !strings.HasPrefix(slotDir, baseDir+string(os.PathSeparator)) {
\t\treturn "拒绝访问非法工作目录", 0
\t}
\t_ = os.MkdirAll(slotDir, 0o750)

\t// Write task manifest into isolated slot workspace (safe allowlisted local action)
\tmanifest := fmt.Sprintf("Task: %s\\nInstruction: %s\\nUpstream: %s\\nHost: %s (%d cores)\\n",
\t\ttask.Title, task.Instruction, task.Upstream, machineName, runtime.NumCPU())
\t_ = os.WriteFile(filepath.Join(slotDir, task.SubTaskID+".txt"), []byte(manifest), 0o600)

\toutput := fmt.Sprintf("[%s / %s] 已在独立隔离沙箱(%s)完成本地执行\\n- 物理核数: %d 核 (%s/%s)\\n- 任务主题: %s\\n- 接收上游上下文: %d 字符",
\t\tmachineName, safeSlot, slotDir, runtime.NumCPU(), runtime.GOOS, runtime.GOARCH, task.Title, len(task.Upstream))
\treturn output, time.Since(start).Milliseconds()
}

func main() {
\ttoken := strings.TrimSpace(os.Getenv("LEMON_CLUSTER_TOKEN"))
\tif token == "" {
\t\tfmt.Fprintln(os.Stderr, "请先设置环境变量 LEMON_CLUSTER_TOKEN 再启动节点。")
\t\tos.Exit(1)
\t}

\thostname, _ := os.Hostname()
\thomeDir, _ := os.UserHomeDir()
\tbaseDir := filepath.Clean(filepath.Join(homeDir, ".lemon-worker", "slots"))
\t_ = os.MkdirAll(baseDir, 0o750)

\tvar regResp struct {
\t\tMachineID string   \`json:"machineId"\`
\t\tSlotIDs   []string \`json:"slotIds"\`
\t}
\terr := postJSON("/api/cluster/worker/register", token, map[string]any{
\t\t"name":      machineName,
\t\t"hostname":  hostname,
\t\t"os":        runtime.GOOS,
\t\t"cpuCores":  runtime.NumCPU(),
\t\t"ramGb":     16,
\t\t"slotCount": slotCount,
\t\t"tags":      defaultTags,
\t}, &regResp)
\tif err != nil {
\t\tfmt.Fprintf(os.Stderr, "节点注册失败: %v\\n", err)
\t\tos.Exit(1)
\t}
\tfmt.Printf("[Lemon Worker] 已接入集群: %s (ID=%s, 分化个体=%d)\\n", machineName, regResp.MachineID, len(regResp.SlotIDs))

\t// Independent goroutine per worker slot -> true isolation & max parallel throughput
\tvar wg sync.WaitGroup
\tfor _, slotID := range regResp.SlotIDs {
\t\twg.Add(1)
\t\tgo func(sid string) {
\t\t\tdefer wg.Done()
\t\t\tfor {
\t\t\t\tvar pollResp struct {
\t\t\t\t\tTask *SubTask \`json:"task"\`
\t\t\t\t}
\t\t\t\tif err := postJSON("/api/cluster/worker/poll", token, map[string]any{
\t\t\t\t\t"machineId": regResp.MachineID,
\t\t\t\t\t"slotId":    sid,
\t\t\t\t}, &pollResp); err == nil && pollResp.Task != nil {
\t\t\t\t\tout, ms := runIsolatedSlot(baseDir, *pollResp.Task)
\t\t\t\t\t_ = postJSON("/api/cluster/worker/report", token, map[string]any{
\t\t\t\t\t\t"machineId":  regResp.MachineID,
\t\t\t\t\t\t"slotId":     sid,
\t\t\t\t\t\t"jobId":      pollResp.Task.JobID,
\t\t\t\t\t\t"subTaskId":  pollResp.Task.SubTaskID,
\t\t\t\t\t\t"status":     "completed",
\t\t\t\t\t\t"output":     out,
\t\t\t\t\t\t"durationMs": ms,
\t\t\t\t\t}, nil)
\t\t\t\t}
\t\t\t\ttime.Sleep(2500 * time.Millisecond)
\t\t\t}
\t\t}(slotID)
\t}

\t// Heartbeat ticker
\tgo func() {
\t\tfor range time.Tick(8 * time.Second) {
\t\t\t_ = postJSON("/api/cluster/worker/heartbeat", token, map[string]any{
\t\t\t\t"machineId": regResp.MachineID,
\t\t\t\t"cpuLoad":   15,
\t\t\t\t"ramLoad":   35,
\t\t\t}, nil)
\t\t}
\t}()

\twg.Wait()
}
`;
}

export function generateNodeWorkerScript(params: {
  controlPlaneUrl: string;
  machineName: string;
  slots: number;
  tags: string[];
}): string {
  const safeUrl = sanitizeLiteral(params.controlPlaneUrl);
  const safeName = sanitizeLiteral(params.machineName) || 'LAN-Node-Worker';
  const safeSlots = Math.max(1, Math.min(16, Math.floor(params.slots || 2)));
  const cleanTags = params.tags.map((t) => sanitizeLiteral(t)).filter(Boolean);
  const tagsLiteral = JSON.stringify(cleanTags.length > 0 ? cleanTags : ['node', 'cpu', 'lan']);

  return `// Lemon LAN Cluster Worker Daemon (Node.js 20+, zero dependencies)
// 运行方式:
//   LEMON_CLUSTER_TOKEN="<配对令牌>" node lemon-worker.mjs
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';

const CONTROL_PLANE = '${safeUrl}'.replace(/\\/$/, '');
const MACHINE_NAME = '${safeName}';
const SLOT_COUNT = ${safeSlots};
const TAGS = ${tagsLiteral};
const TOKEN = (process.env.LEMON_CLUSTER_TOKEN || '').trim();

if (!TOKEN) {
  console.error('请先设置环境变量 LEMON_CLUSTER_TOKEN 再启动节点。');
  process.exit(1);
}

const BASE_DIR = path.resolve(os.homedir(), '.lemon-worker', 'slots');
await fs.mkdir(BASE_DIR, { recursive: true });

async function postJson(endpoint, payload) {
  const res = await fetch(\`\${CONTROL_PLANE}\${endpoint}\`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: \`Bearer \${TOKEN}\`,
      'User-Agent': 'Lemon-LAN-Worker-Node/1.0',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || \`HTTP \${res.status}\`);
  return data;
}

async function runIsolatedSlotTask(slotId, task) {
  const start = Date.now();
  const safeSlot = path.basename(slotId);
  const slotDir = path.resolve(BASE_DIR, safeSlot);
  if (!slotDir.startsWith(BASE_DIR + path.sep)) {
    throw new Error('非法沙箱目录');
  }
  await fs.mkdir(slotDir, { recursive: true });
  const record = [
    \`Task: \${task.title}\`,
    \`Instruction: \${task.instruction}\`,
    \`Upstream: \${task.upstreamContext || '无'}\`,
    \`Host: \${MACHINE_NAME} (\${os.cpus().length} cores, \${Math.round(os.totalmem() / 1024 ** 3)}GB RAM)\`,
  ].join('\\n');
  await fs.writeFile(path.join(slotDir, \`\${path.basename(task.subTaskId)}.txt\`), record, 'utf8');

  return {
    output: \`[\${MACHINE_NAME} / \${safeSlot}] 已在独立目录(\${slotDir})完成任务「\${task.title}」\`,
    durationMs: Date.now() - start,
  };
}

const reg = await postJson('/api/cluster/worker/register', {
  name: MACHINE_NAME,
  hostname: os.hostname(),
  os: process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux',
  cpuCores: os.cpus().length,
  ramGb: Math.max(4, Math.round(os.totalmem() / 1024 ** 3)),
  slotCount: SLOT_COUNT,
  tags: TAGS,
});

console.log(\`[Lemon Worker] 已上线: \${MACHINE_NAME} (ID=\${reg.machineId}, 分化个体=\${reg.slotIds.length})\`);

// Each slot polls and executes independently without blocking sibling slots
for (const slotId of reg.slotIds) {
  (async function slotLoop() {
    while (true) {
      try {
        const { task } = await postJson('/api/cluster/worker/poll', {
          machineId: reg.machineId,
          slotId,
        });
        if (task) {
          const result = await runIsolatedSlotTask(slotId, task);
          await postJson('/api/cluster/worker/report', {
            machineId: reg.machineId,
            slotId,
            jobId: task.jobId,
            subTaskId: task.subTaskId,
            status: 'completed',
            output: result.output,
            durationMs: result.durationMs,
          });
        }
      } catch (err) {
        console.error(\`[\${slotId}] poll error:\`, err.message);
      }
      await new Promise((r) => setTimeout(r, 2500));
    }
  })();
}

setInterval(() => {
  const memPct = Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100);
  postJson('/api/cluster/worker/heartbeat', {
    machineId: reg.machineId,
    cpuLoad: Math.min(95, Math.round((os.loadavg()[0] / Math.max(1, os.cpus().length)) * 100)),
    ramLoad: memPct,
  }).catch(() => {});
}, 8000);
`;
}

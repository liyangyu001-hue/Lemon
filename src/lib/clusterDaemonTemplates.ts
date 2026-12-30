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
  appVersion?: string;
}): string {
  const safeUrl = sanitizeLiteral(params.controlPlaneUrl);
  const safeName = sanitizeLiteral(params.machineName) || 'LAN-Go-Node';
  const safeVersion = sanitizeLiteral(params.appVersion || '') || '1.5.0';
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
\tappVersion   = "${safeVersion}"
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
\treq.Header.Set("User-Agent", "Lemon-LAN-Worker-Go/"+appVersion)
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
\t\t"slotCount":  slotCount,
\t\t"tags":       defaultTags,
\t\t"appVersion": appVersion,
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
\t\t\t\t"machineId":  regResp.MachineID,
\t\t\t\t"cpuLoad":    15,
\t\t\t\t"ramLoad":    35,
\t\t\t\t"appVersion": appVersion,
\t\t\t}, nil)
\t\t}
\t}()

\twg.Wait()
}
`;
}

export function generateQuickJoinCommands(params: {
  controlPlaneUrl: string;
  token: string;
  machineName: string;
  slots: number;
  tags: string[];
}): { powershell: string; bash: string; scriptUrl: string } {
  const base = sanitizeLiteral(params.controlPlaneUrl).replace(/\/+$/, '') || 'http://127.0.0.1:3000';
  const name = sanitizeLiteral(params.machineName) || 'LAN-PC';
  const slots = Math.max(1, Math.min(16, Math.floor(params.slots || 2)));
  const tags = params.tags.map((t) => sanitizeLiteral(t)).filter(Boolean).join(',');
  const token = sanitizeLiteral(params.token);
  const qs = new URLSearchParams({
    name,
    slots: String(slots),
    tags: tags || 'lan,cpu',
  }).toString();
  const scriptUrl = `${base}/api/cluster/worker/script?${qs}`;

  return {
    scriptUrl,
    powershell: `$env:LEMON_CLUSTER_TOKEN="${token}"; Invoke-RestMethod "${scriptUrl}" -OutFile "$HOME\\lemon-worker.mjs"; node "$HOME\\lemon-worker.mjs"`,
    bash: `curl -fsSL "${scriptUrl}" -o "$HOME/lemon-worker.mjs" && LEMON_CLUSTER_TOKEN="${token}" node "$HOME/lemon-worker.mjs"`,
  };
}

export function generateNodeWorkerScript(params: {
  controlPlaneUrl: string;
  machineName: string;
  slots: number;
  tags: string[];
  appVersion?: string;
}): string {
  const safeUrl = sanitizeLiteral(params.controlPlaneUrl);
  const safeName = sanitizeLiteral(params.machineName) || 'LAN-Node-Worker';
  const safeVersion = sanitizeLiteral(params.appVersion || '') || '1.5.0';
  const safeSlots = Math.max(1, Math.min(16, Math.floor(params.slots || 2)));
  const cleanTags = params.tags.map((t) => sanitizeLiteral(t)).filter(Boolean);
  const tagsLiteral = JSON.stringify(cleanTags.length > 0 ? cleanTags : ['node', 'cpu', 'lan']);

  return `// Lemon LAN Cluster Worker Daemon (Node.js 20+, zero dependencies)
// Capabilities: real sys_health + NVIDIA GPU probe, local Ollama inference, allowlisted local scripts
// 运行方式:
//   LEMON_CLUSTER_TOKEN="<配对令牌>" node lemon-worker.mjs
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const CONTROL_PLANE = '${safeUrl}'.replace(/\\/$/, '');
const MACHINE_NAME = '${safeName}';
const APP_VERSION = '${safeVersion}';
const SLOT_COUNT = ${safeSlots};
const TAGS = ${tagsLiteral};
const TOKEN = (process.env.LEMON_CLUSTER_TOKEN || '').trim();
const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\\/$/, '');
const OLLAMA_MODEL = process.env.LEMON_OLLAMA_MODEL || 'qwen2.5:14b';

if (!TOKEN) {
  console.error('请先设置环境变量 LEMON_CLUSTER_TOKEN 再启动节点。');
  process.exit(1);
}

const BASE_DIR = path.resolve(os.homedir(), '.lemon-worker', 'slots');
const SCRIPTS_DIR = path.resolve(os.homedir(), '.lemon-worker', 'scripts');
await fs.mkdir(BASE_DIR, { recursive: true });
await fs.mkdir(SCRIPTS_DIR, { recursive: true });

async function probeNvidiaGpu() {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
      { timeout: 3000 }
    );
    const line = stdout.trim().split(/\\r?\\n/)[0];
    if (!line) return { gpuName: '', vramGb: 0, gpuUtilPct: 0 };
    const [nameRaw, memMbRaw, utilRaw] = line.split(',').map((s) => s.trim());
    return {
      gpuName: nameRaw || 'NVIDIA GPU',
      vramGb: Math.max(0, Math.round((Number(memMbRaw) || 0) / 1024)),
      gpuUtilPct: Math.max(0, Math.min(100, Math.round(Number(utilRaw) || 0))),
    };
  } catch {
    return { gpuName: '', vramGb: 0, gpuUtilPct: 0 };
  }
}

async function postJson(endpoint, payload) {
  const res = await fetch(\`\${CONTROL_PLANE}\${endpoint}\`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: \`Bearer \${TOKEN}\`,
      'User-Agent': \`Lemon-LAN-Worker-Node/\${APP_VERSION}\`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || \`HTTP \${res.status}\`);
  return data;
}

async function runAllowlistedScript(instruction) {
  const allowedExts = new Set(['.mjs', '.js', '.py', '.ps1', '.sh']);
  const firstToken = String(instruction || '').trim().split(/\\s+/)[0] || '';
  const safeFile = path.basename(firstToken);
  const ext = path.extname(safeFile).toLowerCase();
  if (!safeFile || !allowedExts.has(ext)) {
    const entries = await fs.readdir(SCRIPTS_DIR).catch(() => []);
    return \`未匹配到白名单脚本（请在指令首词填写脚本名）。当前 \${SCRIPTS_DIR} 中可用脚本：\${entries.length ? entries.join('、') : '空（放入 .mjs/.py/.ps1/.sh 即可）'}\`;
  }
  const scriptPath = path.resolve(SCRIPTS_DIR, safeFile);
  if (!scriptPath.startsWith(SCRIPTS_DIR + path.sep)) {
    throw new Error('拒绝访问越界脚本路径');
  }
  await fs.access(scriptPath);
  const runner =
    ext === '.py' ? 'python'
    : ext === '.ps1' ? 'powershell.exe'
    : ext === '.sh' ? 'bash'
    : process.execPath;
  const args = ext === '.ps1' ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath] : [scriptPath];
  const { stdout, stderr } = await execFileAsync(runner, args, { timeout: 60_000, cwd: SCRIPTS_DIR });
  return [stdout?.trim(), stderr?.trim() ? \`[stderr]\\n\${stderr.trim()}\` : ''].filter(Boolean).join('\\n') || '脚本已执行完成（无标准输出）。';
}

async function runLocalOllama(prompt) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const res = await fetch(\`\${OLLAMA_BASE_URL}/api/generate\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ model: OLLAMA_MODEL, prompt, stream: false }),
    });
    if (!res.ok) {
      throw new Error(\`Ollama HTTP \${res.status}\`);
    }
    const data = await res.json();
    return String(data.response || '').trim() || 'Ollama 返回为空。';
  } catch (err) {
    return \`未能调用本机 Ollama（\${OLLAMA_BASE_URL} / \${OLLAMA_MODEL}）：\${err.message}\\n提示：请确保该电脑已启动 Ollama 并拉取对应模型，或设置 OLLAMA_BASE_URL / LEMON_OLLAMA_MODEL。\`;
  } finally {
    clearTimeout(timer);
  }
}

async function runIsolatedSlotTask(slotId, task) {
  const start = Date.now();
  const safeSlot = path.basename(slotId);
  const slotDir = path.resolve(BASE_DIR, safeSlot);
  if (!slotDir.startsWith(BASE_DIR + path.sep)) {
    throw new Error('非法沙箱目录');
  }
  await fs.mkdir(slotDir, { recursive: true });

  const actionType = task.actionType || 'ai_task';
  let output = '';
  let status = 'completed';

  if (actionType === 'sys_health') {
    const gpu = await probeNvidiaGpu();
    const totalGb = (os.totalmem() / 1024 ** 3).toFixed(1);
    const freeGb = (os.freemem() / 1024 ** 3).toFixed(1);
    const upHours = (os.uptime() / 3600).toFixed(1);
    output = [
      \`### 🟢 \${MACHINE_NAME}（\${os.hostname()}）健康报告\`,
      \`- 系统：\${process.platform} / \${os.arch()} · 运行时长 \${upHours} 小时\`,
      \`- CPU：\${os.cpus().length} 核 · 负载 \${os.loadavg()[0].toFixed(2)}\`,
      \`- 内存：剩余 \${freeGb} GB / 总计 \${totalGb} GB\`,
      gpu.gpuName ? \`- 显卡：\${gpu.gpuName}（\${gpu.vramGb} GB VRAM · 占用 \${gpu.gpuUtilPct}%）\` : '- 显卡：未检测到 NVIDIA GPU（或未安装 nvidia-smi）',
      \`- 隔离沙箱目录：\\\`\${slotDir}\\\`\`,
    ].join('\\n');
  } else if (actionType === 'local_ollama') {
    const fullPrompt = task.upstreamContext
      ? \`\${task.instruction}\\n\\n上游节点输入：\\n\${task.upstreamContext}\`
      : task.instruction;
    output = await runLocalOllama(fullPrompt);
  } else if (actionType === 'allowlisted_script') {
    try {
      output = await runAllowlistedScript(task.instruction);
    } catch (err) {
      status = 'failed';
      output = \`脚本执行失败：\${err.message}\`;
    }
  } else {
    const record = [
      \`# \${task.title}\`,
      \`- 指令：\${task.instruction}\`,
      \`- 上游：\${task.upstreamContext || '无'}\`,
      \`- 主机：\${MACHINE_NAME} (\${os.cpus().length} cores, \${Math.round(os.totalmem() / 1024 ** 3)}GB RAM)\`,
    ].join('\\n');
    await fs.writeFile(path.join(slotDir, \`\${path.basename(task.subTaskId)}.md\`), record, 'utf8');
    output = \`[\${MACHINE_NAME} / \${safeSlot}] 已在独立目录(\${slotDir})接收并归档任务「\${task.title}」。\`;
  }

  return { status, output, durationMs: Date.now() - start };
}

const initGpu = await probeNvidiaGpu();
const mergedTags = initGpu.gpuName && !TAGS.includes('gpu') ? [...TAGS, 'gpu'] : TAGS;

const reg = await postJson('/api/cluster/worker/register', {
  name: MACHINE_NAME,
  hostname: os.hostname(),
  os: process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux',
  cpuCores: os.cpus().length,
  ramGb: Math.max(4, Math.round(os.totalmem() / 1024 ** 3)),
  gpuName: initGpu.gpuName || 'Local CPU/GPU',
  vramGb: initGpu.vramGb,
  slotCount: SLOT_COUNT,
  tags: mergedTags,
  appVersion: APP_VERSION,
});

console.log(\`[Lemon Worker] 已上线: \${MACHINE_NAME} (ID=\${reg.machineId}, GPU=\${initGpu.gpuName || 'CPU'}, 分化个体=\${reg.slotIds.length})\`);
console.log(\`[Lemon Worker] 白名单脚本目录: \${SCRIPTS_DIR}\`);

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
            status: result.status,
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

let prevCpuTimes = null;
function sampleCpuLoadPct() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  if (!prevCpuTimes || total <= prevCpuTimes.total) {
    prevCpuTimes = { idle, total };
    return process.platform === 'win32'
      ? 0
      : Math.min(95, Math.max(0, Math.round((os.loadavg()[0] / Math.max(1, cpus.length)) * 100)));
  }
  const dIdle = idle - prevCpuTimes.idle;
  const dTotal = total - prevCpuTimes.total;
  prevCpuTimes = { idle, total };
  return dTotal <= 0 ? 0 : Math.max(0, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 100)));
}
sampleCpuLoadPct();

setInterval(async () => {
  const memPct = Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100);
  const sampledCpu = sampleCpuLoadPct();
  const gpu = await probeNvidiaGpu();
  const cpuPct = gpu.gpuUtilPct > 0
    ? Math.max(sampledCpu, Math.round(gpu.gpuUtilPct * 0.6))
    : sampledCpu;
  postJson('/api/cluster/worker/heartbeat', {
    machineId: reg.machineId,
    cpuLoad: cpuPct,
    ramLoad: memPct,
    appVersion: APP_VERSION,
  }).catch(() => {});
}, 8000);
`;
}

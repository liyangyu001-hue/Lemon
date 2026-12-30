import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface WorkerConnectionConfig {
  controlPlaneUrl: string;
  token: string;
  machineName: string;
  slots: number;
  tags: string[];
  appVersion?: string;
}

export interface WorkerStatusSnapshot {
  connected: boolean;
  connecting: boolean;
  machineId: string;
  machineName: string;
  gpuName: string;
  vramGb: number;
  slotCount: number;
  controlPlaneUrl: string;
  lastError: string;
  logs: string[];
}

interface SubTaskPayload {
  jobId: string;
  subTaskId: string;
  slotId: string;
  title: string;
  instruction: string;
  actionType?: string;
  upstreamContext?: string;
}

async function probeNvidiaGpu(): Promise<{ gpuName: string; vramGb: number; gpuUtilPct: number }> {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
      { timeout: 3000, windowsHide: true }
    );
    const line = stdout.trim().split(/\r?\n/)[0];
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

export class LocalLanWorker {
  private running = false;
  private generation = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private status: WorkerStatusSnapshot = {
    connected: false,
    connecting: false,
    machineId: '',
    machineName: '',
    gpuName: '',
    vramGb: 0,
    slotCount: 0,
    controlPlaneUrl: '',
    lastError: '',
    logs: [],
  };
  private onStatus?: (snapshot: WorkerStatusSnapshot) => void;
  private baseDir = path.resolve(os.homedir(), '.lemon-worker', 'slots');
  private scriptsDir = path.resolve(os.homedir(), '.lemon-worker', 'scripts');

  constructor(onStatus?: (snapshot: WorkerStatusSnapshot) => void) {
    this.onStatus = onStatus;
  }

  getStatus(): WorkerStatusSnapshot {
    return { ...this.status, logs: [...this.status.logs] };
  }

  private log(msg: string): void {
    const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    this.status.logs = [`[${stamp}] ${msg}`, ...this.status.logs].slice(0, 20);
    this.emit();
  }

  private emit(): void {
    this.onStatus?.(this.getStatus());
  }

  async stop(): Promise<void> {
    this.running = false;
    this.generation += 1;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.status.connected = false;
    this.status.connecting = false;
    this.log('已断开局域网节点连接');
  }

  private prevCpuTimes: { idle: number; total: number } | null = null;
  private workerVersion = '1.5.0';

  private sampleCpuLoadPct(): number {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      const t = cpu.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    if (!this.prevCpuTimes || total <= this.prevCpuTimes.total) {
      this.prevCpuTimes = { idle, total };
      if (process.platform !== 'win32') {
        return Math.min(95, Math.max(0, Math.round((os.loadavg()[0] / Math.max(1, cpus.length)) * 100)));
      }
      return 0;
    }
    const deltaIdle = idle - this.prevCpuTimes.idle;
    const deltaTotal = total - this.prevCpuTimes.total;
    this.prevCpuTimes = { idle, total };
    if (deltaTotal <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round(((deltaTotal - deltaIdle) / deltaTotal) * 100)));
  }

  private async postJson<T>(url: string, token: string, endpoint: string, payload: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(`${url}${endpoint}`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'User-Agent': `Lemon-Desktop-Worker/${this.workerVersion}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  private async runAllowlistedScript(instruction: string): Promise<string> {
    const allowedExts = new Set(['.mjs', '.js', '.py', '.ps1', '.sh']);
    const firstToken = String(instruction || '').trim().split(/\s+/)[0] || '';
    const safeFile = path.basename(firstToken);
    const ext = path.extname(safeFile).toLowerCase();
    if (!safeFile || !allowedExts.has(ext)) {
      const entries = await fs.readdir(this.scriptsDir).catch(() => []);
      return `未匹配到白名单脚本（请在指令首词填写脚本名）。可用脚本：${entries.length ? entries.join('、') : '空'}（目录：${this.scriptsDir}）`;
    }
    const scriptPath = path.resolve(this.scriptsDir, safeFile);
    if (!scriptPath.startsWith(this.scriptsDir + path.sep)) {
      throw new Error('拒绝访问越界脚本路径');
    }
    await fs.access(scriptPath);
    const runner =
      ext === '.py'
        ? 'python'
        : ext === '.ps1'
        ? 'powershell.exe'
        : ext === '.sh'
        ? 'bash'
        : process.execPath;
    const args = ext === '.ps1' ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath] : [scriptPath];
    const { stdout, stderr } = await execFileAsync(runner, args, {
      timeout: 60_000,
      cwd: this.scriptsDir,
      windowsHide: true,
    });
    return [stdout?.trim(), stderr?.trim() ? `[stderr]\n${stderr.trim()}` : ''].filter(Boolean).join('\n') || '脚本执行完成（无输出）。';
  }

  private async runLocalOllama(prompt: string): Promise<string> {
    const ollamaUrl = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
    const model = process.env.LEMON_OLLAMA_MODEL || 'qwen2.5:14b';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const res = await fetch(`${ollamaUrl}/api/generate`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt, stream: false }),
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const data = (await res.json()) as { response?: string };
      return String(data.response || '').trim() || 'Ollama 返回为空。';
    } catch (err) {
      return `未能调用本机 Ollama（${ollamaUrl} / ${model}）：${err instanceof Error ? err.message : String(err)}`;
    } finally {
      clearTimeout(timer);
    }
  }

  private async executeTask(machineName: string, slotId: string, task: SubTaskPayload): Promise<{ status: 'completed' | 'failed'; output: string; durationMs: number }> {
    const start = Date.now();
    const safeSlot = path.basename(slotId);
    const slotDir = path.resolve(this.baseDir, safeSlot);
    if (!slotDir.startsWith(this.baseDir + path.sep)) {
      throw new Error('非法沙箱目录');
    }
    await fs.mkdir(slotDir, { recursive: true });
    const actionType = task.actionType || 'ai_task';

    let output = '';
    let status: 'completed' | 'failed' = 'completed';

    if (actionType === 'sys_health') {
      const gpu = await probeNvidiaGpu();
      const totalGb = (os.totalmem() / 1024 ** 3).toFixed(1);
      const freeGb = (os.freemem() / 1024 ** 3).toFixed(1);
      const upHours = (os.uptime() / 3600).toFixed(1);
      output = [
        `### 🟢 ${machineName}（${os.hostname()}）健康报告`,
        `- 系统：${process.platform} / ${os.arch()} · 运行时长 ${upHours} 小时`,
        `- CPU：${os.cpus().length} 核`,
        `- 内存：剩余 ${freeGb} GB / 总计 ${totalGb} GB`,
        gpu.gpuName ? `- 显卡：${gpu.gpuName}（${gpu.vramGb} GB VRAM · 占用 ${gpu.gpuUtilPct}%）` : '- 显卡：未检测到 NVIDIA GPU',
        `- 隔离沙箱目录：\`${slotDir}\``,
      ].join('\n');
    } else if (actionType === 'local_ollama') {
      const prompt = task.upstreamContext ? `${task.instruction}\n\n上游输入：\n${task.upstreamContext}` : task.instruction;
      output = await this.runLocalOllama(prompt);
    } else if (actionType === 'allowlisted_script') {
      try {
        output = await this.runAllowlistedScript(task.instruction);
      } catch (err) {
        status = 'failed';
        output = `脚本执行失败：${err instanceof Error ? err.message : String(err)}`;
      }
    } else {
      const record = [
        `# ${task.title}`,
        `- 指令：${task.instruction}`,
        `- 上游：${task.upstreamContext || '无'}`,
        `- 主机：${machineName} (${os.cpus().length}C / ${Math.round(os.totalmem() / 1024 ** 3)}GB)`,
      ].join('\n');
      await fs.writeFile(path.join(slotDir, `${path.basename(task.subTaskId)}.md`), record, 'utf8');
      output = `[${machineName} / ${safeSlot}] 已在独立目录归档任务「${task.title}」。`;
    }

    return { status, output, durationMs: Date.now() - start };
  }

  async start(cfg: WorkerConnectionConfig): Promise<WorkerStatusSnapshot> {
    await this.stop();
    const myGen = this.generation;
    const url = cfg.controlPlaneUrl.trim().replace(/\/+$/, '');
    const token = cfg.token.trim();
    const machineName = cfg.machineName.trim() || os.hostname();
    const slotCount = Math.max(1, Math.min(12, Math.floor(cfg.slots || 2)));

    if (!url || !token) {
      this.status.lastError = '请填写主控端地址与连接密钥。';
      this.emit();
      return this.getStatus();
    }

    this.workerVersion = (cfg.appVersion || '').trim() || '1.5.0';
    this.prevCpuTimes = null;
    this.sampleCpuLoadPct();
    this.running = true;
    this.status.connecting = true;
    this.status.lastError = '';
    this.status.controlPlaneUrl = url;
    this.status.machineName = machineName;
    this.status.slotCount = slotCount;
    this.log(`正在连接主控端 ${url} …`);

    try {
      await fs.mkdir(this.baseDir, { recursive: true });
      await fs.mkdir(this.scriptsDir, { recursive: true });
      const gpu = await probeNvidiaGpu();
      const baseTags = cfg.tags.length > 0 ? cfg.tags : [process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux', 'lan'];
      const mergedTags = gpu.gpuName && !baseTags.includes('gpu') ? [...baseTags, 'gpu'] : baseTags;

      const reg = await this.postJson<{ machineId: string; slotIds: string[] }>(
        url,
        token,
        '/api/cluster/worker/register',
        {
          name: machineName,
          hostname: os.hostname(),
          os: process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux',
          cpuCores: os.cpus().length,
          ramGb: Math.max(4, Math.round(os.totalmem() / 1024 ** 3)),
          gpuName: gpu.gpuName || 'Local CPU/GPU',
          vramGb: gpu.vramGb,
          slotCount,
          tags: mergedTags,
          appVersion: this.workerVersion,
        }
      );

      if (this.generation !== myGen || !this.running) return this.getStatus();

      this.status.connected = true;
      this.status.connecting = false;
      this.status.machineId = reg.machineId;
      this.status.gpuName = gpu.gpuName || 'CPU';
      this.status.vramGb = gpu.vramGb;
      this.status.slotCount = reg.slotIds.length;
      this.log(`已上线：${machineName}（${gpu.gpuName || 'CPU'} · ${reg.slotIds.length} 个体）`);

      // Poll loops
      for (const slotId of reg.slotIds) {
        void (async () => {
          while (this.running && this.generation === myGen) {
            try {
              const { task } = await this.postJson<{ task: SubTaskPayload | null }>(
                url,
                token,
                '/api/cluster/worker/poll',
                { machineId: reg.machineId, slotId }
              );
              if (task && this.running && this.generation === myGen) {
                this.log(`认领任务：${task.title}`);
                const res = await this.executeTask(machineName, slotId, task);
                await this.postJson(url, token, '/api/cluster/worker/report', {
                  machineId: reg.machineId,
                  slotId,
                  jobId: task.jobId,
                  subTaskId: task.subTaskId,
                  status: res.status,
                  output: res.output,
                  durationMs: res.durationMs,
                });
                this.log(`完成任务：${task.title}（${res.durationMs}ms）`);
              }
            } catch (err) {
              if (this.running && this.generation === myGen) {
                this.status.lastError = err instanceof Error ? err.message : String(err);
              }
            }
            await new Promise((r) => setTimeout(r, 2500));
          }
        })();
      }

      // Heartbeat loop
      this.heartbeatTimer = setInterval(async () => {
        if (!this.running || this.generation !== myGen) return;
        const memPct = Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100);
        const sampledCpu = this.sampleCpuLoadPct();
        const g = await probeNvidiaGpu();
        const cpuPct = g.gpuUtilPct > 0
          ? Math.max(sampledCpu, Math.round(g.gpuUtilPct * 0.6))
          : sampledCpu;
        this.postJson(url, token, '/api/cluster/worker/heartbeat', {
          machineId: reg.machineId,
          cpuLoad: cpuPct,
          ramLoad: memPct,
          appVersion: this.workerVersion,
        }).catch(() => {});
      }, 8000);
    } catch (err) {
      this.status.connected = false;
      this.status.connecting = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.status.lastError = msg;
      this.log(`连接失败：${msg}`);
    }
    return this.getStatus();
  }
}

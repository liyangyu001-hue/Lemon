// Safe sandboxed action workbench: path containment, command safety gate & unified line diff
import path from 'node:path';

export type ActionProposalKind = 'write_file' | 'run_command';
export type ActionProposalStatus = 'pending_approval' | 'executed' | 'rejected' | 'failed';
export type ActionSafetyLevel = 'safe' | 'caution' | 'blocked';

export interface ActionProposal {
  id: string;
  kind: ActionProposalKind;
  status: ActionProposalStatus;
  safety: ActionSafetyLevel;
  safetyReasons: string[];
  title: string;
  rationale: string;
  agentId: string;
  agentName: string;
  relativePath?: string;
  content?: string;
  diffText?: string;
  addedLines?: number;
  removedLines?: number;
  command?: string;
  executionOutput?: string;
  createdAt: string;
  executedAt?: string;
}

const FORBIDDEN_PATH_PATTERNS = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)id_rsa/i,
  /(^|\/)settings\.json$/i,
  /(^|\/)cluster-state\.json$/i,
  /(^|\/)desktop-config\.json$/i,
];

export function resolveSandboxedPath(
  workspaceRoot: string,
  relativePath: string
): { ok: boolean; absolutePath?: string; safeRelativePath?: string; error?: string } {
  const root = path.resolve(String(workspaceRoot || ''));
  const raw = String(relativePath || '').trim().replace(/\\/g, '/');

  if (!root || !raw) {
    return { ok: false, error: '工作目录或相对文件路径不能为空。' };
  }
  if (raw.includes('\0')) {
    return { ok: false, error: '文件路径包含非法空字符。' };
  }
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    return { ok: false, error: '禁止使用绝对路径或盘符路径，请仅输入沙箱内的相对路径。' };
  }
  if (raw.split('/').some((seg) => seg === '..')) {
    return { ok: false, error: '检测到路径穿越（..），已拦截。' };
  }

  const normalizedRel = path.posix.normalize(raw).replace(/^\.\//, '');
  if (!normalizedRel || normalizedRel === '.' || normalizedRel.startsWith('..')) {
    return { ok: false, error: '无效的沙箱相对路径。' };
  }
  for (const pat of FORBIDDEN_PATH_PATTERNS) {
    if (pat.test(normalizedRel)) {
      return { ok: false, error: `禁止修改受保护敏感路径：${normalizedRel}` };
    }
  }

  const abs = path.resolve(root, normalizedRel);
  const relBack = path.relative(root, abs);
  if (!relBack || relBack.startsWith('..') || path.isAbsolute(relBack)) {
    return { ok: false, error: '目标文件超出沙箱工作目录边界，已拦截。' };
  }

  return {
    ok: true,
    absolutePath: abs,
    safeRelativePath: relBack.replace(/\\/g, '/'),
  };
}

const BLOCKED_COMMAND_RULES: Array<{ re: RegExp; reason: string }> = [
  { re: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-rf|-fr|--recursive)\b/i, reason: '递归强制删除 (rm -rf)' },
  { re: /\bdel\s+\/[sfq]/i, reason: '批量删除文件 (del /s|/f|/q)' },
  { re: /\brmdir\s+\/s/i, reason: '递归删除目录 (rmdir /s)' },
  { re: /\bremove-item\b.*-recurse/i, reason: '递归删除 (Remove-Item -Recurse)' },
  { re: /\bformat\s+[a-z]:/i, reason: '格式化磁盘' },
  { re: /\b(shutdown|reboot|stop-computer|restart-computer)\b/i, reason: '系统关机/重启指令' },
  { re: /\breg\s+(delete|add)\b/i, reason: '修改 Windows 注册表' },
  { re: /\b(iex|invoke-expression)\b/i, reason: '动态执行代码 (Invoke-Expression)' },
  { re: /powershell.*-enc/i, reason: '编码混淆 PowerShell 指令' },
  { re: /(curl|wget)[^|]*\|\s*(sh|bash|pwsh|powershell)/i, reason: '管道执行远程脚本' },
  { re: />\s*\/dev\//i, reason: '写入系统设备文件' },
  { re: /\bnet\s+(user|localgroup)\b/i, reason: '修改系统用户或权限' },
  { re: /\b(mkfs|dd\s+if=|chmod\s+777)\b/i, reason: '高危磁盘/权限指令' },
];

const CAUTION_COMMAND_RULES: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(npm|pnpm|yarn)\s+(install|i|add)\b/i, reason: '会下载并安装依赖包' },
  { re: /\bpip3?\s+install\b/i, reason: '会下载并安装 Python 依赖' },
  { re: /\bgit\s+(push|reset|clean|checkout\s+--)\b/i, reason: '可能改变仓库状态或推送远端' },
  { re: /\b(curl|wget|invoke-webrequest|invoke-restmethod)\b/i, reason: '发起外部网络请求' },
  { re: /\b(rm|del|mv|move)\b/i, reason: '涉及删除或移动文件' },
];

export function assessCommandSafety(command: string): {
  safety: ActionSafetyLevel;
  reasons: string[];
} {
  const cmd = String(command || '').trim();
  if (!cmd) {
    return { safety: 'blocked', reasons: ['命令内容为空'] };
  }
  if (cmd.length > 500) {
    return { safety: 'blocked', reasons: ['命令过长（超过 500 字符）'] };
  }

  const blockedReasons = BLOCKED_COMMAND_RULES.filter((r) => r.re.test(cmd)).map((r) => r.reason);
  if (blockedReasons.length > 0) {
    return { safety: 'blocked', reasons: blockedReasons };
  }

  const cautionReasons = CAUTION_COMMAND_RULES.filter((r) => r.re.test(cmd)).map((r) => r.reason);
  if (cautionReasons.length > 0) {
    return { safety: 'caution', reasons: cautionReasons };
  }

  return { safety: 'safe', reasons: [] };
}

export function computeUnifiedLineDiff(
  oldContent: string,
  newContent: string,
  filePath: string
): { diffText: string; addedLines: number; removedLines: number } {
  const oldLines = oldContent === '' ? [] : oldContent.replace(/\r\n/g, '\n').split('\n');
  const newLines = newContent === '' ? [] : newContent.replace(/\r\n/g, '\n').split('\n');

  const out: string[] = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
  ];

  // Compact LCS-lite line diff (cap output at 160 lines so UI stays crisp)
  let addedLines = 0;
  let removedLines = 0;

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);
  const ctxStart = Math.max(0, prefix - 2);
  const ctxEnd = Math.min(oldLines.length, oldLines.length - suffix + 2);

  out.push(`@@ -${ctxStart + 1},${Math.max(0, ctxEnd - ctxStart)} +${ctxStart + 1},${Math.max(0, ctxEnd - ctxStart + (newMid.length - oldMid.length))} @@`);

  for (let i = ctxStart; i < prefix; i += 1) {
    out.push(` ${oldLines[i]}`);
  }
  for (const line of oldMid) {
    removedLines += 1;
    out.push(`-${line}`);
  }
  for (const line of newMid) {
    addedLines += 1;
    out.push(`+${line}`);
  }
  for (let i = oldLines.length - suffix; i < Math.min(oldLines.length, oldLines.length - suffix + 2); i += 1) {
    out.push(` ${oldLines[i]}`);
  }

  const maxLines = 160;
  const trimmedOut =
    out.length > maxLines
      ? [...out.slice(0, maxLines), `... (diff truncated, total ${out.length} lines)`]
      : out;

  return {
    diffText: trimmedOut.join('\n'),
    addedLines,
    removedLines,
  };
}

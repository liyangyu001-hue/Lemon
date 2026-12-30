// Local-first surgical sentence-level context trimming (ArcRift-inspired) & local file import validator

export interface TrimmableNote {
  title: string;
  folder?: string;
  content: string;
  pinned?: boolean;
}

export interface TrimmedSnippet {
  title: string;
  folder: string;
  excerpt: string;
  score: number;
}

export interface TrimContextResult {
  snippets: TrimmedSnippet[];
  originalChars: number;
  trimmedChars: number;
  savedPct: number;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'you', 'your', 'can', 'will', 'what',
  'how', 'why', '帮我', '一下', '这个', '那个', '我们', '什么', '怎么', '如何',
  '进行', '需要', '关于', '以及', '可以',
]);

export function tokenizeQuery(text: string): string[] {
  const lower = String(text || '').toLowerCase();
  const tokens = new Set<string>();

  // ASCII / alphanumeric words (>= 2 chars)
  const wordMatches = lower.match(/[a-z0-9_.-]{2,}/g) || [];
  for (const w of wordMatches) {
    if (!STOP_WORDS.has(w)) tokens.add(w);
  }

  // CJK contiguous sequences -> emit bigrams (plus exact 2-char words)
  const cjkChunks = lower.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const chunk of cjkChunks) {
    if (chunk.length <= 4 && !STOP_WORDS.has(chunk)) {
      tokens.add(chunk);
    }
    for (let i = 0; i <= chunk.length - 2; i += 1) {
      const bg = chunk.slice(i, i + 2);
      if (!STOP_WORDS.has(bg)) tokens.add(bg);
    }
  }

  return Array.from(tokens).slice(0, 40);
}

function splitSentences(content: string): string[] {
  return String(content || '')
    .split(/\r?\n+|(?<=[。！？!?；;])\s*|(?<=\.)\s+(?=[A-Z0-9\u4e00-\u9fff])/)
    .map((s) => s.replace(/^[-*#>\s]+/, '').trim())
    .filter((s) => s.length >= 6);
}

function scoreText(text: string, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const hay = text.toLowerCase();
  let score = 0;
  for (const tk of tokens) {
    if (hay.includes(tk)) {
      score += tk.length >= 4 ? 3 : 2;
    }
  }
  return score;
}

export function trimContextForQuery(params: {
  query: string;
  notes: TrimmableNote[];
  maxChars?: number;
}): TrimContextResult {
  const maxChars = Math.max(200, params.maxChars ?? 1200);
  const notes = Array.isArray(params.notes) ? params.notes : [];
  const originalChars = notes.reduce(
    (sum, n) => sum + (n.title?.length || 0) + (n.content?.length || 0),
    0
  );

  if (notes.length === 0 || originalChars === 0) {
    return { snippets: [], originalChars: 0, trimmedChars: 0, savedPct: 0 };
  }

  const tokens = tokenizeQuery(params.query);
  const candidates: Array<TrimmedSnippet & { rawLen: number }> = [];

  for (const note of notes) {
    const titleScore = scoreText(note.title || '', tokens);
    const pinBoost = note.pinned ? 1.5 : 0;
    const sentences = splitSentences(note.content || '');
    const pool = sentences.length > 0 ? sentences : [String(note.content || '').trim()].filter(Boolean);

    for (const s of pool) {
      const sentScore = scoreText(s, tokens);
      const totalScore = sentScore * 2 + titleScore + pinBoost;
      const excerpt = s.length > 260 ? `${s.slice(0, 260)}…` : s;
      candidates.push({
        title: note.title || '未命名笔记',
        folder: note.folder || '默认',
        excerpt,
        score: Number(totalScore.toFixed(2)),
        rawLen: excerpt.length,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.rawLen - b.rawLen);

  // If no tokens matched anything, keep a compact head snippet from top notes
  const hasMatch = candidates.some((c) => c.score >= 2);
  const chosen: TrimmedSnippet[] = [];
  let used = 0;
  const seenKeys = new Set<string>();

  const sourceList = hasMatch ? candidates.filter((c) => c.score >= 1.5) : candidates;
  for (const item of sourceList) {
    const dedupKey = `${item.title}::${item.excerpt.slice(0, 48)}`;
    if (seenKeys.has(dedupKey)) continue;
    if (used + item.excerpt.length > maxChars && chosen.length > 0) break;
    const clipped =
      item.excerpt.length > maxChars - used
        ? `${item.excerpt.slice(0, Math.max(0, maxChars - used - 1))}…`
        : item.excerpt;
    if (!clipped) break;
    seenKeys.add(dedupKey);
    chosen.push({
      title: item.title,
      folder: item.folder,
      excerpt: clipped,
      score: item.score,
    });
    used += clipped.length;
    if (chosen.length >= 10 || used >= maxChars) break;
  }

  const trimmedChars = chosen.reduce((sum, s) => sum + s.excerpt.length, 0);
  const savedPct =
    originalChars > trimmedChars
      ? Math.max(0, Math.min(99, Math.round(((originalChars - trimmedChars) / originalChars) * 100)))
      : 0;

  return {
    snippets: chosen,
    originalChars,
    trimmedChars,
    savedPct,
  };
}

export const ALLOWED_LOCAL_IMPORT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.json',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.py',
  '.css',
  '.html',
  '.yml',
  '.yaml',
  '.csv',
]);

export const MAX_LOCAL_IMPORT_BYTES = 64 * 1024;

export function validateLocalImportFile(
  name: string,
  sizeBytes: number
): { ok: boolean; error?: string } {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    return { ok: false, error: '文件名为空。' };
  }
  const dotIdx = cleanName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? cleanName.slice(dotIdx).toLowerCase() : '';
  if (!ALLOWED_LOCAL_IMPORT_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `不支持的文件类型（${ext || '无后缀'}）。允许：.md / .txt / .json / 代码与配置文本文件。`,
    };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    return { ok: false, error: '文件大小无效。' };
  }
  if (sizeBytes > MAX_LOCAL_IMPORT_BYTES) {
    return {
      ok: false,
      error: `文件超过单文件 64 KB 上限（当前 ${(sizeBytes / 1024).toFixed(1)} KB），请拆分后再导入。`,
    };
  }
  return { ok: true };
}

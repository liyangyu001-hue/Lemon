export function sliceVisibleChatWindow<T>(
  messages: T[],
  visibleCount: number
): { visible: T[]; hiddenCount: number } {
  const safeCount = Math.max(1, Math.floor(visibleCount) || 30);
  if (messages.length <= safeCount) {
    return { visible: messages, hiddenCount: 0 };
  }
  const start = messages.length - safeCount;
  return {
    visible: messages.slice(start),
    hiddenCount: start,
  };
}

export function filterChatMessages<
  T extends { content: string; senderName?: string; role?: string }
>(messages: T[], query: string, senderFilter?: string): T[] {
  const q = String(query || '').trim().toLowerCase();
  const s = String(senderFilter || '').trim().toLowerCase();
  if (!q && !s) return messages;
  return messages.filter((m) => {
    if (s) {
      const hay = `${m.senderName || ''} ${m.role || ''}`.toLowerCase();
      if (!hay.includes(s)) return false;
    }
    if (q) {
      const text = `${m.senderName || ''} ${m.content || ''}`.toLowerCase();
      if (!text.includes(q)) return false;
    }
    return true;
  });
}

export function formatChatDateDivider(timestampIso: string, todayIso?: string): string {
  const d = new Date(timestampIso);
  if (!Number.isFinite(d.getTime())) return '历史消息';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const dateKey = `${y}-${m}-${day}`;

  const refDate = todayIso ? new Date(`${todayIso}T00:00:00`) : new Date();
  const ry = refDate.getFullYear();
  const rm = String(refDate.getMonth() + 1).padStart(2, '0');
  const rd = String(refDate.getDate()).padStart(2, '0');
  const todayKey = `${ry}-${rm}-${rd}`;

  if (dateKey === todayKey) return '今天';
  const yest = new Date(refDate.getTime() - 86_400_000);
  const yestKey = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(
    yest.getDate()
  ).padStart(2, '0')}`;
  if (dateKey === yestKey) return '昨天';
  return `${y}年${m}月${day}日`;
}

export function isNearBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
  thresholdPx = 96
): boolean {
  return scrollHeight - scrollTop - clientHeight <= thresholdPx;
}

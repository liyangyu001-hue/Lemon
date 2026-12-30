// Multi-channel proactive Webhook push payloads & daily schedule guard (OpenClaw-inspired)

export type WebhookChannel = 'feishu' | 'dingtalk' | 'wecom' | 'telegram' | 'generic';

export function detectWebhookChannel(url: string): WebhookChannel {
  const lower = String(url || '').toLowerCase();
  if (lower.includes('open.feishu.cn') || lower.includes('open.larksuite.com')) return 'feishu';
  if (lower.includes('oapi.dingtalk.com')) return 'dingtalk';
  if (lower.includes('qyapi.weixin.qq.com')) return 'wecom';
  if (lower.includes('api.telegram.org')) return 'telegram';
  return 'generic';
}

export function buildWebhookPushPayload(params: {
  url: string;
  title: string;
  markdownBody: string;
}): { channel: WebhookChannel; payload: Record<string, unknown> } {
  const channel = detectWebhookChannel(params.url);
  const title = String(params.title || 'Lemon 每日工作简报').slice(0, 120);
  const body = String(params.markdownBody || '').slice(0, 3500);

  if (channel === 'feishu') {
    return {
      channel,
      payload: {
        msg_type: 'text',
        content: {
          text: `${title}\n\n${body.replace(/[*#`]/g, '')}`,
        },
      },
    };
  }
  if (channel === 'dingtalk') {
    return {
      channel,
      payload: {
        msgtype: 'markdown',
        markdown: {
          title,
          text: `### ${title}\n\n${body}`,
        },
      },
    };
  }
  if (channel === 'wecom') {
    return {
      channel,
      payload: {
        msgtype: 'markdown',
        markdown: {
          content: `### ${title}\n${body}`,
        },
      },
    };
  }
  if (channel === 'telegram') {
    return {
      channel,
      payload: {
        text: `*${title}*\n\n${body}`,
        parse_mode: 'Markdown',
      },
    };
  }
  return {
    channel: 'generic',
    payload: {
      source: 'Lemon AI Studio',
      title,
      content: body,
      timestamp: new Date().toISOString(),
    },
  };
}

export function isDailyPushDue(params: {
  dailyTime: string;
  now: Date;
  lastPushDate: string;
}): { due: boolean; todayKey: string } {
  const match = String(params.dailyTime || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  const y = params.now.getFullYear();
  const m = String(params.now.getMonth() + 1).padStart(2, '0');
  const d = String(params.now.getDate()).padStart(2, '0');
  const todayKey = `${y}-${m}-${d}`;

  if (!match) return { due: false, todayKey };
  const targetH = Number(match[1]);
  const targetM = Number(match[2]);
  if (targetH < 0 || targetH > 23 || targetM < 0 || targetM > 59) {
    return { due: false, todayKey };
  }
  if (params.lastPushDate === todayKey) {
    return { due: false, todayKey };
  }

  const nowMinutes = params.now.getHours() * 60 + params.now.getMinutes();
  const targetMinutes = targetH * 60 + targetM;
  // Trigger within the target minute or up to 5 minutes after
  const due = nowMinutes >= targetMinutes && nowMinutes <= targetMinutes + 5;
  return { due, todayKey };
}

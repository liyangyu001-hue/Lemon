import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWebhookPushPayload,
  detectWebhookChannel,
  isDailyPushDue,
} from './webhookPushLogic.ts';

test('detectWebhookChannel and buildWebhookPushPayload support all 5 platforms', () => {
  assert.equal(detectWebhookChannel('https://open.feishu.cn/open-apis/bot/v2/hook/abc'), 'feishu');
  assert.equal(detectWebhookChannel('https://oapi.dingtalk.com/robot/send?access_token=x'), 'dingtalk');
  assert.equal(detectWebhookChannel('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x'), 'wecom');
  assert.equal(detectWebhookChannel('https://api.telegram.org/bot123/sendMessage'), 'telegram');
  assert.equal(detectWebhookChannel('https://example.com/hook'), 'generic');

  const feishu = buildWebhookPushPayload({
    url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    title: '早报',
    markdownBody: '**在线 2 台**',
  });
  assert.equal(feishu.channel, 'feishu');
  assert.equal(feishu.payload.msg_type, 'text');

  const dt = buildWebhookPushPayload({
    url: 'https://oapi.dingtalk.com/robot/send?access_token=x',
    title: '早报',
    markdownBody: '内容',
  });
  assert.equal(dt.payload.msgtype, 'markdown');

  const wc = buildWebhookPushPayload({
    url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x',
    title: '早报',
    markdownBody: '内容',
  });
  assert.equal(wc.payload.msgtype, 'markdown');

  const tg = buildWebhookPushPayload({
    url: 'https://api.telegram.org/bot123/sendMessage',
    title: '早报',
    markdownBody: '内容',
  });
  assert.equal(tg.payload.parse_mode, 'Markdown');
});

test('isDailyPushDue fires once within 5-minute window and skips duplicates', () => {
  const now = new Date(2026, 11, 30, 9, 2, 0);
  const due = isDailyPushDue({ dailyTime: '09:00', now, lastPushDate: '' });
  assert.equal(due.due, true);
  assert.equal(due.todayKey, '2026-12-30');

  const dup = isDailyPushDue({ dailyTime: '09:00', now, lastPushDate: '2026-12-30' });
  assert.equal(dup.due, false);

  const late = isDailyPushDue({ dailyTime: '08:00', now, lastPushDate: '' });
  assert.equal(late.due, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterChatMessages,
  formatChatDateDivider,
  isNearBottom,
  sliceVisibleChatWindow,
} from './chatViewportLogic.ts';

test('sliceVisibleChatWindow returns newest tail and exact hiddenCount', () => {
  const list = Array.from({ length: 45 }, (_, i) => ({ id: i }));
  const { visible, hiddenCount } = sliceVisibleChatWindow(list, 20);
  assert.equal(visible.length, 20);
  assert.equal(hiddenCount, 25);
  assert.equal(visible[0].id, 25);
  assert.equal(visible[19].id, 44);
  assert.equal(sliceVisibleChatWindow(list, 100).hiddenCount, 0);
});

test('filterChatMessages searches content and sender cleanly', () => {
  const msgs = [
    { content: '讨论一下 ROI 止损线', senderName: 'Lemon' },
    { content: '修复 CSS 溢出 bug', senderName: 'Blueberry' },
    { content: 'PRD 第一版草稿', senderName: 'Peach' },
  ];
  assert.equal(filterChatMessages(msgs, 'roi').length, 1);
  assert.equal(filterChatMessages(msgs, '', 'Blueberry').length, 1);
  assert.equal(filterChatMessages(msgs, '').length, 3);
});

test('formatChatDateDivider labels today, yesterday, and explicit dates', () => {
  assert.equal(formatChatDateDivider('2026-12-27T10:00:00', '2026-12-27'), '今天');
  assert.equal(formatChatDateDivider('2026-12-26T23:59:00', '2026-12-27'), '昨天');
  assert.equal(formatChatDateDivider('2026-12-20T08:00:00', '2026-12-27'), '2026年12月20日');
});

test('isNearBottom honors threshold cleanly', () => {
  assert.equal(isNearBottom(1000, 560, 400, 96), true);
  assert.equal(isNearBottom(1000, 200, 400, 96), false);
});

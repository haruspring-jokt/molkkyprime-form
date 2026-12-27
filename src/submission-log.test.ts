import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { submissionLogCells } from './submission-log.js';
import type { SubmissionLogRow } from './submission-log.js';

const headers = [
  '受付番号', 'submissionId', '試合ID', '受付日時', '送信内容', '訂正判定',
  'シート反映状態', 'JSON更新状態', 'Discord投稿状態', 'エラー詳細',
  ...Array.from({ length: 6 }, (_, i) => `ホーム選手ID${i + 1}`),
  ...Array.from({ length: 6 }, (_, i) => `アウェイ選手ID${i + 1}`)
];
const log: SubmissionLogRow = {
  receiptNumber: 'receipt', submissionId: 'submission', matchId: 'GE32', timestamp: 'time',
  payload: '{"note":"note"}', correction: '訂正', sheetStatus: '完了', jsonStatus: 'スキップ',
  discordStatus: 'スキップ', error: '', homePlayerIds: ['h1', 'h2', 'h3'],
  awayPlayerIds: ['a1', 'a2', 'a3', 'a4']
};

test('結果受付の22項目を見出し順に依存せず対応付ける', () => {
  const reordered = ['追加列', ...headers].reverse();
  const cells = submissionLogCells(reordered, log);
  const byName = new Map(cells.map(cell => [reordered[cell.columnIndex], cell.value]));
  assert.deepEqual(headers.map(header => byName.get(header)), [
    'receipt', 'submission', 'GE32', 'time', '{"note":"note"}', '訂正', '完了',
    'スキップ', 'スキップ', '', 'h1', 'h2', 'h3', '', '', '', 'a1', 'a2', 'a3', 'a4', '', ''
  ]);
  assert.equal(byName.has('追加列'), false);
});

test('見出しの不足・重複や選手数の超過はエラーにする', () => {
  assert.throws(() => submissionLogCells(headers.filter(name => name !== 'submissionId'), log), /submissionId/);
  assert.throws(() => submissionLogCells([...headers, '試合ID'], log), /試合ID/);
  assert.throws(() => submissionLogCells(headers, { ...log, awayPlayerIds: Array(7).fill('a') }), /列数/);
});

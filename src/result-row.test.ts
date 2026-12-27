import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { resultCells } from './result-row.js';
import type { ResultRow } from './result-row.js';

const headers = [
  '試合ID', 'タイムスタンプ', 'フォーム送信者', 'メールアドレス', '節', 'ホームCID', 'アウェイCID',
  ...Array.from({ length: 6 }, (_, i) => `ホーム選手${i + 1}`),
  ...Array.from({ length: 6 }, (_, i) => `アウェイ選手${i + 1}`),
  'ホーム獲得セット数', 'アウェイ獲得セット数',
  ...Array.from({ length: 8 }, (_, i) => [`🔴ホーム第${i + 1}セット得点`, `🔵アウェイ第${i + 1}セット得点`]).flat(),
  '備考'
];
const result: ResultRow = {
  matchId: 'GE32', timestamp: '2026-12-27T12:00:00+09:00', senderName: '送信者',
  senderEmail: 'sender@example.com', round: 7, homeClubId: 'H', awayClubId: 'A',
  homePlayerIds: ['h1', 'h2', 'h3'], awayPlayerIds: ['a1', 'a2', 'a3'],
  homeSets: 4, awaySets: 0,
  sets: Array.from({ length: 4 }, (_, i) => ({ homePoints: 50, awayPoints: i })),
  note: '備考'
};

test('見出し順に依存せず試合ID・選手ID・得点と空欄を対応付ける', () => {
  const reordered = ['追加列', ...headers].reverse();
  const cells = resultCells(reordered, result);
  const byName = new Map(cells.map(cell => [reordered[cell.columnIndex], cell.value]));
  assert.deepEqual(headers.map(header => byName.get(header)), [
    'GE32', '2026-12-27T12:00:00+09:00', '送信者', 'sender@example.com', 7, 'H', 'A',
    'h1', 'h2', 'h3', '', '', '', 'a1', 'a2', 'a3', '', '', '',
    4, 0, 50, 0, 50, 1, 50, 2, 50, 3, '', '', '', '', '', '', '', '', '備考'
  ]);
  assert.equal(byName.has('追加列'), false);
  assert.equal(cells.length, headers.length);
});

test('見出しの不足・重複や格納数の超過はエラーにする', () => {
  assert.throws(() => resultCells(headers.filter(name => name !== '試合ID'), result), /試合ID/);
  assert.throws(() => resultCells([...headers, '試合ID'], result), /試合ID/);
  assert.throws(() => resultCells(headers, { ...result, homePlayerIds: Array(7).fill('h') }), /列数/);
  assert.throws(() => resultCells(headers, { ...result, sets: Array(9).fill({ homePoints: 50, awayPoints: 0 }) }), /列数/);
});

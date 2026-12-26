import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { getPlayerCountNotice, isValidSetScore, validateScores, validatePlayers } from './validation.js';

test('出場人数に応じて警告の種類を切り替える', () => {
  for (const count of [0, 1, 2, 7, 8]) assert.equal(getPlayerCountNotice(count)?.type, 'danger');
  assert.deepEqual(getPlayerCountNotice(3), { type: 'warning', message: '4名出場カウントがされません。' });
  for (const count of [4, 5, 6]) assert.equal(getPlayerCountNotice(count), null);
});

test('得点欄の強調表示には個々のセットの妥当性を使う', () => {
  assert.equal(isValidSetScore({ homePoints: 50, awayPoints: 0 }), true);
  assert.equal(isValidSetScore({ homePoints: 49, awayPoints: 50 }), true);
  assert.equal(isValidSetScore({ homePoints: 50, awayPoints: 50 }), false);
  assert.equal(isValidSetScore({ homePoints: 49, awayPoints: 49 }), false);
  assert.equal(isValidSetScore({ homePoints: NaN, awayPoints: 50 }), false);
  assert.equal(isValidSetScore({ homePoints: 50, awayPoints: -1 }), false);
});

test('有効な終了結果と得点の整合を検証する', () => {
  const home = { homePoints: 50, awayPoints: 0 };
  const away = { homePoints: 49, awayPoints: 50 };
  for (const [h, a] of [[4, 0], [4, 1], [4, 2], [5, 3], [4, 4], [0, 4], [3, 5]] as const) {
    assert.deepEqual(validateScores(h, a, [...Array(h).fill(home), ...Array(a).fill(away)]), []);
  }
  assert.notDeepEqual(validateScores(4, 3, [...Array(4).fill(home), ...Array(3).fill(away)]), []);
  assert.notDeepEqual(validateScores(5, 4, [...Array(5).fill(home), ...Array(4).fill(away)]), []);
  assert.notDeepEqual(validateScores(4, 0, Array(4).fill({ homePoints: 50, awayPoints: 50 })), []);
  assert.notDeepEqual(validateScores(4, 0, [home, home, home, away]), []);
  assert.notDeepEqual(validateScores(4, 0, [home, home, home, { homePoints: NaN, awayPoints: 0 }]), []);
});

test('選手人数の上下限と重複を検証する', () => {
  assert.deepEqual(validatePlayers(['a', 'b', 'c'], ['1', '2', '3', '4', '5', '6']), []);
  assert.notDeepEqual(validatePlayers(['a', 'b'], ['1', '2', '3']), []);
  assert.notDeepEqual(validatePlayers(['a', 'b', 'b'], ['1', '2', '3']), []);
  assert.notDeepEqual(validatePlayers(['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['1', '2', '3']), []);
});

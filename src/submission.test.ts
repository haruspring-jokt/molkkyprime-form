import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { areFormFlagsEnabled } from './sheets.js';
import { submissionFingerprint, validateSubmission } from './submission.js';
import type { SubmissionMaster } from './submission.js';

const master: SubmissionMaster = {
  season: '2026-27',
  scheduleYksi: [{ gid: 'GE01', sec: 1, hcid: 'H', acid: 'A' }],
  scheduleKaksi: [{ gid: 'GEC01', sec: 1, hcid: 'CH', acid: 'CA' }],
  players: [
    ...['h1', 'h2', 'h3'].map(pid => ({
      pid, playerName: pid, cid: 'H', isActiveYksi: true, isActiveKaksi: false
    })),
    ...['a1', 'a2', 'a3'].map(pid => ({
      pid, playerName: pid, cid: 'A', isActiveYksi: true, isActiveKaksi: false
    })),
    ...['ch1', 'ch2', 'ch3'].map(pid => ({
      pid, playerName: pid, cid: 'CH', isActiveYksi: false, isActiveKaksi: true
    })),
    ...['ca1', 'ca2', 'ca3'].map(pid => ({
      pid, playerName: pid, cid: 'CA', isActiveYksi: false, isActiveKaksi: true
    }))
  ]
};

const validSubmission = {
  submissionId: '4e917b68-a889-4de3-b36d-6decc40a9917',
  season: '2026-27',
  division: 'yukshi',
  matchId: 'GE01',
  senderName: '送信者',
  senderEmail: 'sender@example.com',
  homeSets: 4,
  awaySets: 0,
  sets: Array.from({ length: 4 }, () => ({ homePoints: 50, awayPoints: 0 })),
  homePlayerIds: ['h1', 'h2', 'h3'],
  awayPlayerIds: ['a1', 'a2', 'a3'],
  note: ''
};

test('試合・クラブ別の有効選手と有効なセット結果を受け付ける', () => {
  assert.deepEqual(validateSubmission(validSubmission, master), validSubmission);
  assert.equal(validateSubmission({
    ...validSubmission,
    division: 'challenge',
    matchId: 'GEC01',
    homePlayerIds: ['ch1', 'ch2', 'ch3'],
    awayPlayerIds: ['ca1', 'ca2', 'ca3']
  }, master).division, 'challenge');
});

test('試合と選手の対応・得点・submissionIdが不正なら拒否する', () => {
  assert.throws(() => validateSubmission({
    ...validSubmission,
    homePlayerIds: ['a1', 'a2', 'a3']
  }, master), /有効選手一覧/);
  assert.throws(() => validateSubmission({
    ...validSubmission,
    sets: [{ homePoints: 50, awayPoints: 50 }, ...validSubmission.sets.slice(1)]
  }, master), /セット/);
  assert.throws(() => validateSubmission({
    ...validSubmission,
    submissionId: 'not-a-uuid'
  }, master), /submissionId/);
});

test('冪等キーの指紋は同一内容で安定し、内容変更で変わる', () => {
  const submission = validateSubmission(validSubmission, master);
  assert.equal(submissionFingerprint(submission), submissionFingerprint(submission));
  assert.notEqual(
    submissionFingerprint(submission),
    submissionFingerprint(validateSubmission({ ...validSubmission, note: '訂正' }, master))
  );
});

test('JSON更新とDiscord投稿は両フラグONの場合だけ許可する', () => {
  assert.equal(areFormFlagsEnabled({ jsonUpdate: 'ON', discordPost: 'ON' }), true);
  assert.equal(areFormFlagsEnabled({ jsonUpdate: 'ON', discordPost: 'OFF' }), false);
  assert.equal(areFormFlagsEnabled({ jsonUpdate: 'OFF', discordPost: 'ON' }), false);
  assert.equal(areFormFlagsEnabled({ jsonUpdate: 'OFF', discordPost: 'OFF' }), false);
});

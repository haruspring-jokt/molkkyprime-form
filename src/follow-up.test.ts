import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { postDiscord, runFollowUp, updateJson } from './follow-up.js';
import type { SubmissionState } from './firestore-store.js';
import type { FormFlags } from './sheets.js';
import type { SubmissionPayload } from './submission.js';

const match = { gid: 'GE01', sec: 7, hcid: 'H', acid: 'A', hcn: 'ホームクラブ', acn: 'アウェイクラブ' };
const submission: SubmissionPayload = {
  submissionId: '4e917b68-a889-4de3-b36d-6decc40a9917',
  season: '2026-27', division: 'yukshi', matchId: 'GE01', senderName: '送信者',
  senderEmail: 'sender@example.com', homeSets: 4, awaySets: 0,
  sets: Array.from({ length: 4 }, () => ({ homePoints: 50, awayPoints: 20 })),
  homePlayerIds: ['h1', 'h2', 'h3'], awayPlayerIds: ['a1', 'a2', 'a3'], note: ''
};
const initial: SubmissionState = {
  submissionId: submission.submissionId, fingerprint: 'fingerprint', division: 'yukshi', matchId: 'GE01',
  receiptNumber: 'R-1', receivedAt: '2026-12-27T15:02:03.000Z', status: 'processing', leaseUntil: '', claimToken: 'claim',
  correction: '新規', sheetStatus: '完了', jsonStatus: '未実行', discordStatus: '未実行',
  error: '', jsonAttempts: '0'
};
const on: FormFlags = { jsonUpdate: 'ON', discordPost: 'ON' };

test('JSON更新後にDiscordを実行し、各段階をチェックポイントに記録する', async () => {
  const events: string[] = [];
  const result = await runFollowUp(initial, submission, match, {
    readFlags: async () => on,
    checkpoint: async state => { events.push(`${state.jsonStatus}/${state.discordStatus}`); },
    updateJson: async () => { events.push('GAS'); return { status: '完了', error: '' }; },
    postDiscord: async (_submission, _match, receivedAt) => {
      assert.equal(receivedAt, initial.receivedAt);
      events.push('Discord');
      return { status: '完了', error: '' };
    }
  });
  assert.deepEqual(events, ['実行中/未実行', 'GAS', '完了/未実行', '完了/実行中', 'Discord', '完了/完了']);
  assert.equal(result.jsonAttempts, '1');
});

test('片方OFFまたは設定読取失敗なら両方スキップする', async () => {
  for (const flags of [
    { jsonUpdate: 'OFF', discordPost: 'ON' },
    { jsonUpdate: 'ON', discordPost: 'OFF' }
  ] as FormFlags[]) {
    const result = await runFollowUp(initial, submission, match, {
      readFlags: async () => flags,
      checkpoint: async () => {},
      updateJson: async () => { throw new Error('実行してはいけない'); },
      postDiscord: async () => { throw new Error('実行してはいけない'); }
    });
    assert.equal(result.jsonStatus, 'スキップ（フラグOFF）');
    assert.equal(result.discordStatus, 'スキップ（フラグOFF）');
  }
  const result = await runFollowUp(initial, submission, match, {
    readFlags: async () => { throw new Error('設定エラー'); },
    checkpoint: async () => {}
  });
  assert.equal(result.jsonStatus, 'スキップ（設定読取失敗）');
  assert.equal(result.discordStatus, 'スキップ（設定読取失敗）');
  assert.match(result.error, /設定エラー/);
});

test('JSON失敗でもDiscordを実行し、両方のエラーを記録する', async () => {
  const result = await runFollowUp(initial, submission, match, {
    readFlags: async () => on, checkpoint: async () => {},
    updateJson: async () => ({ status: '失敗', error: 'GAS障害' }),
    postDiscord: async () => ({ status: '成否不明', error: 'Discord通信障害' })
  });
  assert.equal(result.jsonStatus, '失敗');
  assert.equal(result.discordStatus, '成否不明');
  assert.match(result.error, /GAS障害/);
  assert.match(result.error, /Discord通信障害/);
});

test('JSONの成否不明は最大3回まで試行し、訂正のDiscordはスキップする', async () => {
  let calls = 0;
  const result = await runFollowUp({ ...initial, correction: '訂正' }, submission, match, {
    readFlags: async () => on, checkpoint: async () => {},
    updateJson: async () => { calls++; return { status: '成否不明', error: 'タイムアウト' }; },
    postDiscord: async () => { throw new Error('訂正で投稿してはいけない'); }
  });
  assert.equal(calls, 3);
  assert.equal(result.jsonAttempts, '3');
  assert.equal(result.jsonStatus, '成否不明');
  assert.equal(result.discordStatus, 'スキップ（訂正）');
});

test('再開時は完了済み段階を繰り返さず、Discord実行中は成否不明とする', async () => {
  const result = await runFollowUp({
    ...initial, jsonStatus: '完了', jsonAttempts: '1', discordStatus: '実行中'
  }, submission, match, {
    readFlags: async () => on, checkpoint: async () => {},
    updateJson: async () => { throw new Error('再実行してはいけない'); },
    postDiscord: async () => { throw new Error('再投稿してはいけない'); }
  });
  assert.equal(result.jsonStatus, '完了');
  assert.equal(result.discordStatus, '成否不明');
  assert.match(result.error, /運営側で確認/);
});

test('Discord投稿後の記録失敗からの再開では投稿し直さない', async () => {
  let persisted: SubmissionState = { ...initial, jsonStatus: '完了' };
  let calls = 0;
  await assert.rejects(runFollowUp(persisted, submission, match, {
    readFlags: async () => on,
    checkpoint: async state => {
      if (state.discordStatus === '完了') throw new Error('記録失敗');
      persisted = state;
    },
    postDiscord: async () => { calls++; return { status: '完了', error: '' }; }
  }), /記録失敗/);
  assert.equal(persisted.discordStatus, '実行中');
  const resumed = await runFollowUp(persisted, submission, match, {
    readFlags: async () => on,
    checkpoint: async () => {},
    postDiscord: async () => { calls++; return { status: '完了', error: '' }; }
  });
  assert.equal(resumed.discordStatus, '成否不明');
  assert.equal(calls, 1);
});

test('中断したJSON更新は記録済み試行回数から再開する', async () => {
  let calls = 0;
  const result = await runFollowUp({ ...initial, jsonStatus: '実行中', jsonAttempts: '2' }, submission, match, {
    readFlags: async () => on, checkpoint: async () => {},
    updateJson: async () => { calls++; return { status: '完了', error: '' }; },
    postDiscord: async () => ({ status: '完了', error: '' })
  });
  assert.equal(calls, 1);
  assert.equal(result.jsonAttempts, '3');
  assert.equal(result.jsonStatus, '完了');
});

test('チェックポイントの記録に失敗した場合は外部処理を開始しない', async () => {
  let called = false;
  await assert.rejects(runFollowUp(initial, submission, match, {
    readFlags: async () => on,
    checkpoint: async () => { throw new Error('記録失敗'); },
    updateJson: async () => { called = true; return { status: '完了', error: '' }; }
  }), /記録失敗/);
  assert.equal(called, false);
});

test('実行中のJSON更新がフラグOFFで再開された場合は成否不明として記録する', async () => {
  const result = await runFollowUp({ ...initial, jsonStatus: '実行中', jsonAttempts: '1' }, submission, match, {
    readFlags: async () => ({ jsonUpdate: 'OFF', discordPost: 'ON' }),
    checkpoint: async () => {}
  });
  assert.equal(result.jsonStatus, '成否不明');
  assert.equal(result.discordStatus, 'スキップ（フラグOFF）');
  assert.match(result.error, /成否不明/);
});

test('GASはsecretとsubmissionIdをJSONで送り、失敗詳細を安全に記録する', async t => {
  const oldUrl = process.env.API_GAS_WEBHOOK_URL;
  const oldSecret = process.env.API_GAS_SHARED_SECRET;
  process.env.API_GAS_WEBHOOK_URL = 'https://gas.example.test/exec';
  process.env.API_GAS_SHARED_SECRET = 'test-secret';
  try {
    t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { secret: 'test-secret', submissionId: submission.submissionId });
      return Response.json({ ok: false, error: 'unauthorized test-secret' });
    });
    const result = await updateJson(submission.submissionId);
    assert.equal(result.status, '失敗');
    assert.match(result.error, /unauthorized/);
    assert.doesNotMatch(result.error, /test-secret/);
  } finally {
    if (oldUrl === undefined) delete process.env.API_GAS_WEBHOOK_URL; else process.env.API_GAS_WEBHOOK_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.API_GAS_SHARED_SECRET; else process.env.API_GAS_SHARED_SECRET = oldSecret;
  }
});

test('GASの成功応答を検証し、通信失敗は成否不明として扱う', async t => {
  const oldUrl = process.env.API_GAS_WEBHOOK_URL;
  const oldSecret = process.env.API_GAS_SHARED_SECRET;
  process.env.API_GAS_WEBHOOK_URL = 'https://gas.example.test/exec';
  process.env.API_GAS_SHARED_SECRET = 'test-secret';
  try {
    let response: unknown = { ok: true, submissionId: submission.submissionId };
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(response));
    assert.equal((await updateJson(submission.submissionId)).status, '完了');
    response = { ok: true, submissionId: '別のID' };
    assert.equal((await updateJson(submission.submissionId)).status, '成否不明');
    fetchMock.mock.mockImplementation(async () => { throw new Error('network error'); });
    assert.equal((await updateJson(submission.submissionId)).status, '成否不明');
  } finally {
    if (oldUrl === undefined) delete process.env.API_GAS_WEBHOOK_URL; else process.env.API_GAS_WEBHOOK_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.API_GAS_SHARED_SECRET; else process.env.API_GAS_SHARED_SECRET = oldSecret;
  }
});

test('Discord速報をディビジョン別の埋め込み形式で送信する', async t => {
  const oldYukshi = process.env.DISCORD_WEBHOOK_URL_YUKSHI;
  const oldChallenge = process.env.DISCORD_WEBHOOK_URL_CHALLENGE;
  process.env.DISCORD_WEBHOOK_URL_YUKSHI = 'https://discord.example.test/yukshi';
  process.env.DISCORD_WEBHOOK_URL_CHALLENGE = 'https://discord.example.test/challenge';
  try {
    const requests: { path: string; body: unknown }[] = [];
    t.mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      assert.equal(new URL(String(url)).searchParams.get('wait'), 'true');
      assert.equal(init?.method, 'POST');
      requests.push({ path: new URL(String(url)).pathname, body: JSON.parse(String(init?.body)) as unknown });
      return Response.json({ id: '12345' });
    });

    const eightSets = Array.from({ length: 8 }, (_, index) =>
      index % 2 === 0 ? { homePoints: 50, awayPoints: index } : { homePoints: index, awayPoints: 50 });
    const sixSets = Array.from({ length: 6 }, (_, index) =>
      [0, 1, 3, 5].includes(index) ? { homePoints: 50, awayPoints: index } : { homePoints: index, awayPoints: 50 });
    assert.equal((await postDiscord(submission, match, initial.receivedAt)).status, '完了');
    assert.equal((await postDiscord({
      ...submission, division: 'challenge', homeSets: 4, awaySets: 4, sets: eightSets
    }, match, initial.receivedAt)).status, '完了');
    assert.equal((await postDiscord({
      ...submission, homeSets: 4, awaySets: 2, sets: sixSets
    }, match, initial.receivedAt)).status, '完了');
    const home = '<:home:1159179846865874944>';
    const away = '<:away:1159179884119678854>';
    for (const [index, sets] of [submission.sets, eightSets, sixSets].entries()) {
      assert.deepEqual(requests[index], {
        path: index === 1 ? '/challenge' : '/yukshi',
        body: {
          embeds: [{
            title: index === 1 ? '<:challenge:1344657403156889712> プライムチャレンジ 試合速報' :
              '<:yksi:1344657285821184128> プライムユクシ 試合速報',
            color: index === 1 ? 0x91c39b : 0x0092ef,
            description: '【試合】 7節 ホームクラブ アウェイクラブ',
            fields: [
              { name: '結果', value: `${home} ホーム ホームクラブ 4 - ${[0, 4, 2][index]} アウェイ アウェイクラブ ${away}`, inline: false },
              { name: 'スコア', value: sets.map((set, i) => `<${i + 1}> ${home} ${set.homePoints} - ${set.awayPoints} ${away}`).join('\n'), inline: false },
              { name: '送信日時', value: '2026/12/28 00:02:03', inline: true },
              { name: '送信者', value: '送信者', inline: true },
              { name: '結果ページ', value: 'https://www.molkkyprime.com/match/?gid=GE01', inline: false },
              { name: '順位表', value: 'https://www.molkkyprime.com/schedule/', inline: false }
            ]
          }],
          allowed_mentions: { parse: [] }
        }
      });
    }
  } finally {
    if (oldYukshi === undefined) delete process.env.DISCORD_WEBHOOK_URL_YUKSHI; else process.env.DISCORD_WEBHOOK_URL_YUKSHI = oldYukshi;
    if (oldChallenge === undefined) delete process.env.DISCORD_WEBHOOK_URL_CHALLENGE; else process.env.DISCORD_WEBHOOK_URL_CHALLENGE = oldChallenge;
  }
});

test('Discord速報の受付日時やクラブ名が不正な場合は投稿しない', async t => {
  const oldUrl = process.env.DISCORD_WEBHOOK_URL_YUKSHI;
  process.env.DISCORD_WEBHOOK_URL_YUKSHI = 'https://discord.example.test/yukshi';
  try {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: '12345' }));
    assert.equal((await postDiscord(submission, match, 'invalid')).status, '失敗');
    assert.equal((await postDiscord(submission, { ...match, hcn: '' }, initial.receivedAt)).status, '失敗');
    assert.equal((await postDiscord(submission, { ...match, hcn: 'x'.repeat(1100) }, initial.receivedAt)).status, '失敗');
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally {
    if (oldUrl === undefined) delete process.env.DISCORD_WEBHOOK_URL_YUKSHI; else process.env.DISCORD_WEBHOOK_URL_YUKSHI = oldUrl;
  }
});

test('Discord通信失敗は成否不明として自動再投稿しない', async t => {
  const oldUrl = process.env.DISCORD_WEBHOOK_URL_YUKSHI;
  process.env.DISCORD_WEBHOOK_URL_YUKSHI = 'https://discord.example.test/webhook';
  try {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('network error'); });
    const result = await runFollowUp({ ...initial, jsonStatus: '完了' }, submission, match, {
      readFlags: async () => on, checkpoint: async () => {}
    });
    assert.equal(calls, 1);
    assert.equal(result.discordStatus, '成否不明');
    const retry = await runFollowUp(result, submission, match, {
      readFlags: async () => on, checkpoint: async () => {}
    });
    assert.equal(retry.discordStatus, '成否不明');
    assert.equal(calls, 1);
  } finally {
    if (oldUrl === undefined) delete process.env.DISCORD_WEBHOOK_URL_YUKSHI; else process.env.DISCORD_WEBHOOK_URL_YUKSHI = oldUrl;
  }
});

test('対象ディビジョンのWebhook未設定時は他のWebhookに送信しない', async t => {
  const oldYukshi = process.env.DISCORD_WEBHOOK_URL_YUKSHI;
  const oldChallenge = process.env.DISCORD_WEBHOOK_URL_CHALLENGE;
  const oldLegacy = process.env.DISCORD_WEBHOOK_URL;
  try {
    process.env.DISCORD_WEBHOOK_URL = 'https://discord.example.test/legacy';
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: '12345' }));
    for (const [division, missing, other] of [
      ['yukshi', 'DISCORD_WEBHOOK_URL_YUKSHI', 'DISCORD_WEBHOOK_URL_CHALLENGE'],
      ['challenge', 'DISCORD_WEBHOOK_URL_CHALLENGE', 'DISCORD_WEBHOOK_URL_YUKSHI']
    ] as const) {
      delete process.env[missing];
      process.env[other] = 'https://discord.example.test/other';
      const result = await postDiscord({ ...submission, division }, match, initial.receivedAt);
      assert.equal(result.status, '失敗');
      assert.match(result.error, new RegExp(missing));
    }
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally {
    if (oldYukshi === undefined) delete process.env.DISCORD_WEBHOOK_URL_YUKSHI; else process.env.DISCORD_WEBHOOK_URL_YUKSHI = oldYukshi;
    if (oldChallenge === undefined) delete process.env.DISCORD_WEBHOOK_URL_CHALLENGE; else process.env.DISCORD_WEBHOOK_URL_CHALLENGE = oldChallenge;
    if (oldLegacy === undefined) delete process.env.DISCORD_WEBHOOK_URL; else process.env.DISCORD_WEBHOOK_URL = oldLegacy;
  }
});

test('エラー詳細に両ディビジョンのWebhook URLを含めない', async () => {
  const oldYukshi = process.env.DISCORD_WEBHOOK_URL_YUKSHI;
  const oldChallenge = process.env.DISCORD_WEBHOOK_URL_CHALLENGE;
  const yukshi = 'https://discord.example.test/webhook';
  const challenge = `${yukshi}/challenge`;
  process.env.DISCORD_WEBHOOK_URL_YUKSHI = yukshi;
  process.env.DISCORD_WEBHOOK_URL_CHALLENGE = challenge;
  try {
    const result = await runFollowUp(initial, submission, match, {
      readFlags: async () => { throw new Error(`${yukshi} ${challenge}`); },
      checkpoint: async () => {}
    });
    assert.doesNotMatch(result.error, /discord\.example\.test|challenge/);
    assert.equal(result.error.match(/\[非表示\]/g)?.length, 2);
  } finally {
    if (oldYukshi === undefined) delete process.env.DISCORD_WEBHOOK_URL_YUKSHI; else process.env.DISCORD_WEBHOOK_URL_YUKSHI = oldYukshi;
    if (oldChallenge === undefined) delete process.env.DISCORD_WEBHOOK_URL_CHALLENGE; else process.env.DISCORD_WEBHOOK_URL_CHALLENGE = oldChallenge;
  }
});

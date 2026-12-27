import type { SubmissionState } from './firestore-store.js';
import { areFormFlagsEnabled } from './sheets.js';
import type { FormFlags } from './sheets.js';
import type { ScheduleMatch, SubmissionPayload } from './submission.js';

type Outcome = { status: '完了' | '失敗' | '成否不明'; error: string };
type Checkpoint = (state: SubmissionState) => Promise<void>;
const maxJsonAttempts = 3;

function message(error: unknown): string {
  return error instanceof Error ? error.message : '不明なエラー';
}

function safeDetail(detail: string): string {
  let result = detail;
  const secrets = [
    process.env.API_GAS_SHARED_SECRET, process.env.API_GAS_WEBHOOK_URL,
    process.env.DISCORD_WEBHOOK_URL_YUKSHI, process.env.DISCORD_WEBHOOK_URL_CHALLENGE
  ].filter((secret): secret is string => Boolean(secret)).sort((a, b) => b.length - a.length);
  for (const secret of secrets) result = result.replaceAll(secret, '[非表示]');
  return result.slice(0, 1000);
}

function config(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name}が設定されていません。`);
  return value;
}

function endpoint(name: string): string {
  const value = config(name);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name}のURLが不正です。`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error(`${name}には認証情報を含まないHTTPS URLを指定してください。`);
  }
  return value;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function updateJson(submissionId: string): Promise<Outcome> {
  let url: string;
  let secret: string;
  try {
    url = endpoint('API_GAS_WEBHOOK_URL');
    secret = config('API_GAS_SHARED_SECRET');
  } catch (error) {
    return { status: '失敗', error: message(error) };
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret, submissionId }),
      signal: AbortSignal.timeout(30_000)
    });
  } catch {
    return { status: '成否不明', error: 'API GASへの通信が失敗またはタイムアウトしました。' };
  }
  if (!response.ok) {
    return {
      status: response.status >= 500 ? '成否不明' : '失敗',
      error: `API GASがHTTP ${response.status}を返しました。`
    };
  }
  let body: unknown;
  try {
    body = await response.json() as unknown;
  } catch {
    return { status: '成否不明', error: 'API GASの応答がJSONではありません。' };
  }
  if (!record(body) || typeof body.ok !== 'boolean') {
    return { status: '成否不明', error: 'API GASの応答形式が不正です。' };
  }
  if (!body.ok) {
    return { status: '失敗', error: `API GAS: ${safeDetail(typeof body.error === 'string' ? body.error : 'エラー詳細なし')}` };
  }
  if (body.submissionId !== submissionId) {
    return { status: '成否不明', error: 'API GASの応答のsubmissionIdが一致しません。' };
  }
  return { status: '完了', error: '' };
}

function discordEmbed(submission: SubmissionPayload, match: ScheduleMatch, receivedAt: string) {
  if (!match.hcn || !match.acn) throw new Error('試合のクラブ名がマスターデータにありません。');
  const timestamp = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).format(new Date(receivedAt));
  const home = '<:home:1159179846865874944>';
  const away = '<:away:1159179884119678854>';
  const scores = submission.sets.map((set, index) =>
    `<${index + 1}> ${home} ${set.homePoints} - ${set.awayPoints} ${away}`).join('\n');
  const embed = {
    title: submission.division === 'yukshi'
      ? '<:yksi:1344657285821184128> プライムユクシ 試合速報'
      : '<:challenge:1344657403156889712> プライムチャレンジ 試合速報',
    color: submission.division === 'yukshi' ? 0x0092ef : 0x91c39b,
    description: `【試合】 ${match.sec}節 ${match.hcn} ${match.acn}`,
    fields: [
      { name: '結果', value: `${home} ホーム ${match.hcn} ${submission.homeSets} - ${submission.awaySets} アウェイ ${match.acn} ${away}`, inline: false },
      { name: 'スコア', value: scores, inline: false },
      { name: '送信日時', value: timestamp, inline: true },
      { name: '送信者', value: submission.senderName, inline: true },
      { name: '結果ページ', value: `https://www.molkkyprime.com/match/?gid=${encodeURIComponent(submission.matchId)}`, inline: false },
      { name: '順位表', value: 'https://www.molkkyprime.com/schedule/', inline: false }
    ]
  };
  const length = embed.title.length + embed.description.length +
    embed.fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  if (embed.description.length > 4096 || embed.fields.some(field => field.value.length > 1024) || length > 6000) {
    throw new Error('Discord速報が文字数制限を超えています。');
  }
  return embed;
}

export async function postDiscord(submission: SubmissionPayload, match: ScheduleMatch, receivedAt: string): Promise<Outcome> {
  let url: string;
  let embed: ReturnType<typeof discordEmbed>;
  try {
    const key = submission.division === 'yukshi' ? 'DISCORD_WEBHOOK_URL_YUKSHI' : 'DISCORD_WEBHOOK_URL_CHALLENGE';
    const webhook = new URL(endpoint(key));
    webhook.searchParams.set('wait', 'true');
    url = webhook.toString();
    embed = discordEmbed(submission, match, receivedAt);
  } catch (error) {
    return { status: '失敗', error: message(error) };
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000)
    });
  } catch {
    return { status: '成否不明', error: 'Discordへの通信が失敗またはタイムアウトしました。' };
  }
  if (!response.ok) {
    return {
      status: response.status >= 500 ? '成否不明' : '失敗',
      error: `DiscordがHTTP ${response.status}を返しました。`
    };
  }
  let body: unknown;
  try {
    body = await response.json() as unknown;
  } catch {
    return { status: '成否不明', error: 'Discordの投稿確認応答を読み取れません。' };
  }
  if (!record(body) || typeof body.id !== 'string' || !body.id) {
    return { status: '成否不明', error: 'Discordの投稿確認応答にメッセージIDがありません。' };
  }
  return { status: '完了', error: '' };
}

function pending(status: string): boolean {
  return status === '未実行' || status === '判定待ち' || status === '実行中';
}

function addError(existing: string, detail: string): string {
  return [existing, detail].filter(Boolean).join('\n');
}

export async function runFollowUp(
  initial: SubmissionState,
  submission: SubmissionPayload,
  match: ScheduleMatch,
  dependencies: {
    readFlags: () => Promise<FormFlags>;
    checkpoint: Checkpoint;
    updateJson?: typeof updateJson;
    postDiscord?: typeof postDiscord;
  }
): Promise<SubmissionState> {
  let state = initial;
  const save = async (changes: Partial<SubmissionState>) => {
    state = { ...state, ...changes };
    await dependencies.checkpoint(state);
  };
  // A Discord request marked as started may already have reached Discord.
  if (state.discordStatus === '実行中') {
    await save({
      discordStatus: '成否不明',
      error: addError(state.error, 'Discord投稿の成否を確認できません。運営側で確認してください。')
    });
  }
  let flags: FormFlags;
  try {
    flags = await dependencies.readFlags();
  } catch (error) {
    await save({
      jsonStatus: state.jsonStatus === '実行中' ? '成否不明' :
        pending(state.jsonStatus) ? 'スキップ（設定読取失敗）' : state.jsonStatus,
      discordStatus: pending(state.discordStatus) ? 'スキップ（設定読取失敗）' : state.discordStatus,
      error: addError(state.error, `${state.jsonStatus === '実行中' ? 'JSON更新の成否不明。' : ''}フォーム設定の読取失敗: ${safeDetail(message(error))}`)
    });
    return state;
  }
  if (!areFormFlagsEnabled(flags)) {
    await save({
      jsonStatus: state.jsonStatus === '実行中' ? '成否不明' :
        pending(state.jsonStatus) ? 'スキップ（フラグOFF）' : state.jsonStatus,
      discordStatus: pending(state.discordStatus) ? 'スキップ（フラグOFF）' : state.discordStatus,
      error: addError(state.error, state.jsonStatus === '実行中' ? 'JSON更新の成否不明。フラグOFFのため再実行しません。' : '')
    });
    return state;
  }

  if (pending(state.jsonStatus)) {
    let attempts = Number(state.jsonAttempts || '0');
    if (!Number.isSafeInteger(attempts) || attempts < 0 || attempts > maxJsonAttempts) {
      throw new Error('JSON更新の試行回数が不正です。');
    }
    let outcome: Outcome = { status: '成否不明', error: 'JSON更新の成否を確認できません。' };
    while (attempts < maxJsonAttempts) {
      attempts++;
      await save({ jsonStatus: '実行中', jsonAttempts: String(attempts) });
      outcome = await (dependencies.updateJson ?? updateJson)(submission.submissionId);
      if (outcome.status !== '成否不明') break;
    }
    await save({
      jsonStatus: outcome.status,
      error: addError(state.error, outcome.status === '完了' ? '' : `JSON更新: ${outcome.error}`)
    });
  }

  if (pending(state.discordStatus)) {
    if (state.correction === '訂正') {
      await save({ discordStatus: 'スキップ（訂正）' });
    } else {
      await save({ discordStatus: '実行中' });
      const outcome = await (dependencies.postDiscord ?? postDiscord)(submission, match, state.receivedAt);
      await save({
        discordStatus: outcome.status,
        error: addError(state.error, outcome.status === '完了' ? '' : `Discord投稿: ${outcome.error}`)
      });
    }
  }
  return state;
}

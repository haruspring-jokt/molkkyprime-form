import { createHash } from 'node:crypto';
import { validatePlayers, validateScores } from './validation.js';
import type { SetScore } from './validation.js';

export interface SubmissionPayload {
  submissionId: string;
  season: string;
  division: 'yukshi' | 'challenge';
  matchId: string;
  senderName: string;
  senderEmail: string;
  homeSets: number;
  awaySets: number;
  sets: SetScore[];
  homePlayerIds: string[];
  awayPlayerIds: string[];
  note: string;
}

export interface ScheduleMatch {
  gid: string;
  sec: number;
  hcid: string;
  acid: string;
  hcn?: string;
  acn?: string;
}

export interface MasterPlayer {
  pid: string;
  playerName: string;
  cid: string;
  isActiveYksi: boolean;
  isActiveKaksi: boolean;
}

export interface SubmissionMaster {
  season: string;
  scheduleYksi: ScheduleMatch[];
  scheduleKaksi: ScheduleMatch[];
  players: MasterPlayer[];
}

export function isScheduleMatch(value: unknown): value is ScheduleMatch {
  if (!isRecord(value)) return false;
  return typeof value.gid === 'string' && typeof value.sec === 'number' &&
    typeof value.hcid === 'string' && typeof value.acid === 'string';
}

export function isMasterPlayer(value: unknown): value is MasterPlayer {
  if (!isRecord(value)) return false;
  return typeof value.pid === 'string' && typeof value.playerName === 'string' &&
    typeof value.cid === 'string' && typeof value.isActiveYksi === 'boolean' &&
    typeof value.isActiveKaksi === 'boolean';
}

export class SubmissionInputError extends Error {
  readonly statusCode = 400;
}

export class SubmissionConflictError extends Error {
  readonly statusCode = 409;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(value: unknown, name: string, maximumLength: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maximumLength) {
    throw new SubmissionInputError(`${name}を正しく入力してください。`);
  }
  return value.trim();
}

function integerField(value: unknown, name: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new SubmissionInputError(`${name}の値が不正です。`);
  }
  return value;
}

function playerIds(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) {
    throw new SubmissionInputError(`${name}の選択内容が不正です。`);
  }
  const ids = value.filter((id): id is string => typeof id === 'string');
  if (ids.length !== value.length) throw new SubmissionInputError(`${name}の選択内容が不正です。`);
  return ids;
}

export function validateSubmission(value: unknown, master: SubmissionMaster): SubmissionPayload {
  if (!isRecord(value)) throw new SubmissionInputError('送信内容の形式が不正です。');

  const submissionId = stringField(value.submissionId, 'submissionId', 36).toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId)) {
    throw new SubmissionInputError('submissionIdの形式が不正です。');
  }
  const season = stringField(value.season, 'シーズン', 20);
  if (season !== master.season) throw new SubmissionInputError('現行シーズン以外の試合は送信できません。');

  if (value.division !== 'yukshi' && value.division !== 'challenge') {
    throw new SubmissionInputError('ディビジョンの指定が不正です。');
  }
  const division = value.division;
  const matchId = stringField(value.matchId, '試合', 100);
  const matches = division === 'yukshi' ? master.scheduleYksi : master.scheduleKaksi;
  const match = matches.find(item => item.gid === matchId);
  if (!match) throw new SubmissionInputError('選択した試合が見つかりません。');

  const senderName = stringField(value.senderName, '送信者名', 100);
  const senderEmail = stringField(value.senderEmail, 'メールアドレス', 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) {
    throw new SubmissionInputError('メールアドレスを正しく入力してください。');
  }
  const homeSets = integerField(value.homeSets, 'ホーム獲得セット数', 0, 5);
  const awaySets = integerField(value.awaySets, 'アウェイ獲得セット数', 0, 5);
  if (!Array.isArray(value.sets)) throw new SubmissionInputError('セット得点の形式が不正です。');
  const sets = value.sets.map((score, index) => {
    if (!isRecord(score)) throw new SubmissionInputError(`第${index + 1}セットの形式が不正です。`);
    return {
      homePoints: integerField(score.homePoints, `第${index + 1}セットのホーム得点`, 0, 50),
      awayPoints: integerField(score.awayPoints, `第${index + 1}セットのアウェイ得点`, 0, 50)
    };
  });
  const errors = validateScores(homeSets, awaySets, sets);
  if (errors.length) throw new SubmissionInputError(errors.join('\n'));

  const homePlayerIds = playerIds(value.homePlayerIds, 'ホーム選手');
  const awayPlayerIds = playerIds(value.awayPlayerIds, 'アウェイ選手');
  const playerErrors = validatePlayers(homePlayerIds, awayPlayerIds);
  if (playerErrors.length) throw new SubmissionInputError(playerErrors.join('\n'));
  const homePlayerIdsAllowed = new Set(master.players
    .filter(player => (division === 'yukshi' ? player.isActiveYksi : player.isActiveKaksi) &&
      player.cid === match.hcid)
    .map(player => player.pid));
  const awayPlayerIdsAllowed = new Set(master.players
    .filter(player => (division === 'yukshi' ? player.isActiveYksi : player.isActiveKaksi) &&
      player.cid === match.acid)
    .map(player => player.pid));
  if (homePlayerIds.some(id => !homePlayerIdsAllowed.has(id)) ||
      awayPlayerIds.some(id => !awayPlayerIdsAllowed.has(id)) ||
      new Set([...homePlayerIds, ...awayPlayerIds]).size !== homePlayerIds.length + awayPlayerIds.length) {
    throw new SubmissionInputError('選択した選手が試合の有効選手一覧に含まれていません。');
  }

  if (value.note !== undefined && typeof value.note !== 'string') {
    throw new SubmissionInputError('備考の形式が不正です。');
  }
  const note = typeof value.note === 'string' ? value.note.trim() : '';
  if (note.length > 2000) throw new SubmissionInputError('備考は2000文字以内で入力してください。');
  return {
    submissionId, season, division, matchId, senderName, senderEmail,
    homeSets, awaySets, sets, homePlayerIds, awayPlayerIds, note
  };
}

export function submissionFingerprint(submission: SubmissionPayload): string {
  return createHash('sha256').update(JSON.stringify(submission)).digest('hex');
}

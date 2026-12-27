import { claimMatchLock, claimSubmission, releaseMatchLock, updateSubmissionState } from './firestore-store.js';
import type { SubmissionState } from './firestore-store.js';
import { areFormFlagsEnabled, playerNames, readFormFlags, resultExists, verifyGame, writeResult, writeSubmissionLog } from './sheets.js';
import type { ResultRow } from './result-row.js';
import type { SubmissionLogRow } from './submission-log.js';
import {
  SubmissionConflictError,
  submissionFingerprint,
  validateSubmission
} from './submission.js';
import type { SubmissionMaster, SubmissionPayload } from './submission.js';

export interface SubmissionResponse {
  receiptNumber: string;
  status: '受付完了' | '処理中';
  correction: string;
  sheetStatus: string;
  jsonStatus: string;
  discordStatus: string;
  message?: string;
}

function scheduleFor(master: SubmissionMaster, division: SubmissionPayload['division']) {
  return division === 'yukshi' ? master.scheduleYksi : master.scheduleKaksi;
}

function makeResult(submission: SubmissionPayload, master: SubmissionMaster, timestamp: string): ResultRow {
  const match = scheduleFor(master, submission.division).find(item => item.gid === submission.matchId);
  if (!match) throw new Error('送信対象の試合が公式マスターデータから見つかりません。');
  return {
    matchId: match.gid,
    timestamp,
    senderName: submission.senderName,
    senderEmail: submission.senderEmail,
    round: match.sec,
    homeClubId: match.hcid,
    awayClubId: match.acid,
    homePlayerIds: submission.homePlayerIds,
    awayPlayerIds: submission.awayPlayerIds,
    homeSets: submission.homeSets,
    awaySets: submission.awaySets,
    sets: submission.sets,
    note: submission.note
  };
}

function makeLog(
  submission: SubmissionPayload,
  state: SubmissionState,
  correction: string,
  sheetStatus: string,
  jsonStatus: string,
  discordStatus: string,
  error: string
): SubmissionLogRow {
  return {
    receiptNumber: state.receiptNumber,
    submissionId: submission.submissionId,
    matchId: submission.matchId,
    timestamp: state.receivedAt,
    payload: JSON.stringify(submission),
    correction,
    sheetStatus,
    jsonStatus,
    discordStatus,
    error,
    homePlayerIds: submission.homePlayerIds,
    awayPlayerIds: submission.awayPlayerIds
  };
}

function responseFromState(state: SubmissionState): SubmissionResponse {
  return {
    receiptNumber: state.receiptNumber,
    status: state.status === 'processing' ? '処理中' : '受付完了',
    correction: state.correction,
    sheetStatus: state.sheetStatus,
    jsonStatus: state.jsonStatus,
    discordStatus: state.discordStatus,
    ...(state.error ? { message: state.error } : {})
  };
}

export async function processSubmission(
  body: unknown,
  master: SubmissionMaster
): Promise<SubmissionResponse> {
  const submission = validateSubmission(body, master);
  const fingerprint = submissionFingerprint(submission);
  const claim = await claimSubmission(
    submission.submissionId,
    fingerprint,
    submission.division,
    submission.matchId
  );
  if (claim.kind !== 'claimed') return responseFromState(claim.state);

  let state = claim.state;
  let logCreated = false;
  let resultWritten = false;
  let gameVerified = false;
  let result: ResultRow | undefined;
  let matchLock: SubmissionState | undefined;
  let correction = state.correction || '判定中';

  try {
    const matchClaim = await claimMatchLock(submission.division, submission.matchId);
    if (matchClaim.kind !== 'claimed') {
      throw new SubmissionConflictError('同じ試合の送信を処理中です。時間をおいて同じ内容を再送してください。');
    }
    matchLock = matchClaim.state;
    result = makeResult(submission, master, state.receivedAt);
    await writeSubmissionLog(
      submission.division,
      makeLog(submission, state, correction, '処理中', '判定待ち', '判定待ち', '')
    );
    logCreated = true;

    if (correction === '判定中') {
      correction = await resultExists(submission.division, submission.matchId) ? '訂正' : '新規';
      state = { ...state, correction };
      await updateSubmissionState(state);
      await writeSubmissionLog(
        submission.division,
        makeLog(submission, state, correction, '処理中', '判定待ち', '判定待ち', '')
      );
    }
    if (correction !== '新規' && correction !== '訂正') {
      throw new Error('新規・訂正の判定が不正です。');
    }
    await writeResult(submission.division, result, correction);
    resultWritten = true;
    await verifyGame(submission.division, {
      result,
      homePlayerNames: playerNames(master.players, submission.homePlayerIds),
      awayPlayerNames: playerNames(master.players, submission.awayPlayerIds)
    });
    gameVerified = true;

    let jsonStatus: string;
    let discordStatus: string;
    let error = '';
    try {
      const flags = await readFormFlags(submission.division);
      if (!areFormFlagsEnabled(flags)) {
        jsonStatus = 'スキップ（フラグOFF）';
        discordStatus = 'スキップ（フラグOFF）';
      } else {
        jsonStatus = '未接続（未実行）';
        discordStatus = '未接続（未実行）';
        error = '両フラグがONですが、JSON更新・Discord投稿の処理は未接続のため実行していません。';
      }
    } catch (flagError) {
      jsonStatus = 'スキップ（設定読取失敗）';
      discordStatus = 'スキップ（設定読取失敗）';
      error = flagError instanceof Error ? flagError.message : 'フォーム設定を読み取れませんでした。';
    }

    state = {
      ...state,
      status: 'completed',
      correction,
      sheetStatus: '完了',
      jsonStatus,
      discordStatus,
      error,
      leaseUntil: ''
    };
    await writeSubmissionLog(
      submission.division,
      makeLog(submission, state, correction, state.sheetStatus, jsonStatus, discordStatus, error)
    );
    await updateSubmissionState(state);
    return responseFromState(state);
  } catch (error) {
    const message = error instanceof Error ? error.message : '送信処理に失敗しました。';
    state = {
      ...state,
      status: 'failed',
      correction,
      sheetStatus: !resultWritten ? '失敗' : gameVerified ? '完了（後続記録失敗）' : 'Game反映確認失敗',
      jsonStatus: 'スキップ（処理失敗）',
      discordStatus: 'スキップ（処理失敗）',
      error: message,
      leaseUntil: ''
    };
    const followUpErrors: unknown[] = [];
    if (logCreated) {
      try {
        await writeSubmissionLog(
          submission.division,
          makeLog(submission, state, correction, state.sheetStatus, state.jsonStatus, state.discordStatus, message)
        );
      } catch (logError) {
        followUpErrors.push(logError);
      }
    }
    try {
      await updateSubmissionState(state);
    } catch (stateError) {
      followUpErrors.push(stateError);
    }
    if (followUpErrors.length) {
      throw new AggregateError([error, ...followUpErrors], '送信処理と失敗状態の記録に失敗しました。');
    }
    throw error;
  } finally {
    if (matchLock) await releaseMatchLock(matchLock);
  }
}

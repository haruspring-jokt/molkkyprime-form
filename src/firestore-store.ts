import { createHash, randomUUID } from 'node:crypto';
import { googleApiRequest, GoogleApiError } from './google-api.js';
import { SubmissionConflictError } from './submission.js';

const collection = 'formSubmissions';
const leaseMilliseconds = 10 * 60 * 1000;
const firestoreApi = 'https://firestore.googleapis.com/v1';

export interface SubmissionState {
  submissionId: string;
  fingerprint: string;
  division: string;
  matchId: string;
  receiptNumber: string;
  receivedAt: string;
  status: 'processing' | 'completed' | 'failed';
  leaseUntil: string;
  claimToken: string;
  correction: string;
  sheetStatus: string;
  jsonStatus: string;
  discordStatus: string;
  error: string;
  jsonAttempts: string;
}

type FirestoreDocument = {
  name: string;
  updateTime: string;
  fields?: Record<string, { stringValue?: string }>;
};

export type SubmissionClaim =
  | { kind: 'claimed'; state: SubmissionState }
  | { kind: 'processing'; state: SubmissionState }
  | { kind: 'completed'; state: SubmissionState };

function projectId(): string {
  const value = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  if (!value) throw new Error('GCP_PROJECT_IDまたはGOOGLE_CLOUD_PROJECTが設定されていません。');
  return value;
}

function databaseUrl(): string {
  return `${firestoreApi}/projects/${encodeURIComponent(projectId())}/databases/(default)/documents`;
}

function documentName(submissionId: string): string {
  return `projects/${encodeURIComponent(projectId())}/databases/(default)/documents/${collection}/${submissionId}`;
}

function encodedFields(state: SubmissionState): FirestoreDocument['fields'] {
  return Object.fromEntries(Object.entries(state).map(([key, value]) => [key, { stringValue: value }]));
}

function readState(document: FirestoreDocument): SubmissionState {
  const fields = document.fields ?? {};
  const value = (key: keyof SubmissionState) => fields[key]?.stringValue ?? '';
  const status = value('status');
  if (status !== 'processing' && status !== 'completed' && status !== 'failed') {
    throw new Error('Firestoreの受付状態が不正です。');
  }
  return {
    submissionId: value('submissionId'),
    fingerprint: value('fingerprint'),
    division: value('division'),
    matchId: value('matchId'),
    receiptNumber: value('receiptNumber'),
    receivedAt: value('receivedAt'),
    status,
    leaseUntil: value('leaseUntil'),
    claimToken: value('claimToken'),
    correction: value('correction'),
    sheetStatus: value('sheetStatus'),
    jsonStatus: value('jsonStatus'),
    discordStatus: value('discordStatus'),
    error: value('error'),
    jsonAttempts: value('jsonAttempts')
  };
}

function initialState(
  submissionId: string,
  fingerprint: string,
  division: string,
  matchId: string,
  now: Date
): SubmissionState {
  const receivedAt = now.toISOString();
  return {
    submissionId,
    fingerprint,
    division,
    matchId,
    receiptNumber: `R-${receivedAt.replace(/\D/g, '').slice(0, 14)}-${randomUUID().slice(0, 8).toUpperCase()}`,
    receivedAt,
    status: 'processing',
    leaseUntil: new Date(now.getTime() + leaseMilliseconds).toISOString(),
    claimToken: randomUUID(),
    correction: '',
    sheetStatus: '処理中',
    jsonStatus: '未実行',
    discordStatus: '未実行',
    error: '',
    jsonAttempts: '0'
  };
}

async function commit(
  transaction: string,
  name: string,
  state: SubmissionState,
  precondition: { exists: false } | { updateTime: string }
): Promise<void> {
  await googleApiRequest('Firestore', `${databaseUrl()}:commit`, {
    method: 'POST',
    data: {
      transaction,
      writes: [{ update: { name, fields: encodedFields(state) }, currentDocument: precondition }]
    }
  });
}

async function closeReadTransaction(transaction: string): Promise<void> {
  await googleApiRequest('Firestore', `${databaseUrl()}:rollback`, {
    method: 'POST',
    data: { transaction }
  });
}

export async function claimSubmission(
  submissionId: string,
  fingerprint: string,
  division: string,
  matchId: string
): Promise<SubmissionClaim> {
  const name = documentName(submissionId);
  for (let attempt = 0; attempt < 3; attempt++) {
    const transactionResponse = await googleApiRequest<{ transaction: string }>(
      'Firestore',
      `${databaseUrl()}:beginTransaction`,
      { method: 'POST', data: { options: { readWrite: {} } } }
    );
    const transaction = transactionResponse.transaction;
    let document: FirestoreDocument | undefined;
    try {
      document = await googleApiRequest<FirestoreDocument>('Firestore', `${firestoreApi}/${name}`, {
        params: { transaction }
      });
    } catch (error) {
      if (!(error instanceof GoogleApiError) || error.statusCode !== 404) throw error;
    }

    if (!document) {
      const state = initialState(submissionId, fingerprint, division, matchId, new Date());
      try {
        await commit(transaction, name, state, { exists: false });
        return { kind: 'claimed', state };
      } catch (error) {
        if (error instanceof GoogleApiError && [400, 409, 412].includes(error.statusCode ?? 0)) continue;
        throw error;
      }
    }

    const existing = readState(document);
    if (existing.fingerprint !== fingerprint) {
      await closeReadTransaction(transaction);
      throw new SubmissionConflictError('同じsubmissionIdで異なる送信内容は受け付けられません。');
    }
    if (existing.status === 'completed') {
      await closeReadTransaction(transaction);
      return { kind: 'completed', state: existing };
    }
    if (existing.status === 'processing' && Date.parse(existing.leaseUntil) > Date.now()) {
      await closeReadTransaction(transaction);
      return { kind: 'processing', state: existing };
    }

    const state: SubmissionState = {
      ...existing,
      status: 'processing',
      leaseUntil: new Date(Date.now() + leaseMilliseconds).toISOString(),
      claimToken: randomUUID()
    };
    try {
      await commit(transaction, name, state, { updateTime: document.updateTime });
      return { kind: 'claimed', state };
    } catch (error) {
      if (error instanceof GoogleApiError && [400, 409, 412].includes(error.statusCode ?? 0)) continue;
      throw error;
    }
  }
  throw new Error('Firestoreの冪等ロックを取得できませんでした。再試行してください。');
}

export async function updateSubmissionState(state: SubmissionState): Promise<void> {
  const name = documentName(state.submissionId);
  const { transaction } = await googleApiRequest<{ transaction: string }>(
    'Firestore', `${databaseUrl()}:beginTransaction`,
    { method: 'POST', data: { options: { readWrite: {} } } }
  );
  const document = await googleApiRequest<FirestoreDocument>('Firestore', `${firestoreApi}/${name}`, {
    params: { transaction }
  });
  const current = readState(document);
  if (!state.claimToken || current.claimToken !== state.claimToken || current.status !== 'processing' ||
      !(Date.parse(current.leaseUntil) > Date.now())) {
    await closeReadTransaction(transaction);
    throw new Error('受付処理のロックが失効しました。');
  }
  await commit(transaction, name, state, { updateTime: document.updateTime });
}

function matchLockId(division: string, matchId: string): string {
  const hash = createHash('sha256').update(`${division}\0${matchId}`).digest('hex');
  return `match-${hash}`;
}

export async function claimMatchLock(division: string, matchId: string): Promise<SubmissionClaim> {
  const lockId = matchLockId(division, matchId);
  const fingerprint = createHash('sha256').update(`match-lock:${division}:${matchId}`).digest('hex');
  return claimSubmission(lockId, fingerprint, division, matchId);
}

export async function releaseMatchLock(state: SubmissionState): Promise<void> {
  const name = documentName(state.submissionId);
  const document = await googleApiRequest<FirestoreDocument>('Firestore', `${firestoreApi}/${name}`);
  if (readState(document).claimToken !== state.claimToken) return;
  await googleApiRequest(
    'Firestore',
    `${firestoreApi}/${name}`,
    { method: 'DELETE', params: { 'currentDocument.updateTime': document.updateTime } }
  );
}

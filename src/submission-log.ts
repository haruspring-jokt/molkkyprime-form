import { cellsByHeader } from './result-row.js';
import type { ResultCell } from './result-row.js';

export interface SubmissionLogRow {
  receiptNumber: string;
  submissionId: string;
  matchId: string;
  timestamp: string;
  payload: string;
  correction: string;
  sheetStatus: string;
  jsonStatus: string;
  discordStatus: string;
  error: string;
  homePlayerIds: string[];
  awayPlayerIds: string[];
}

export function submissionLogCells(headers: string[], row: SubmissionLogRow): ResultCell[] {
  if (row.homePlayerIds.length > 6 || row.awayPlayerIds.length > 6) {
    throw new Error('結果受付の列数を超える選手が指定されました。');
  }
  const values = new Map<string, string | number>([
    ['受付番号', row.receiptNumber],
    ['submissionId', row.submissionId],
    ['試合ID', row.matchId],
    ['受付日時', row.timestamp],
    ['送信内容', row.payload],
    ['訂正判定', row.correction],
    ['シート反映状態', row.sheetStatus],
    ['JSON更新状態', row.jsonStatus],
    ['Discord投稿状態', row.discordStatus],
    ['エラー詳細', row.error]
  ]);
  for (let i = 0; i < 6; i++) {
    values.set(`ホーム選手ID${i + 1}`, row.homePlayerIds[i] ?? '');
    values.set(`アウェイ選手ID${i + 1}`, row.awayPlayerIds[i] ?? '');
  }
  return cellsByHeader(headers, values, '結果受付');
}

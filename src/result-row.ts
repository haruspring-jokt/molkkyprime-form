import type { SetScore } from './validation.js';

export interface ResultRow {
  matchId: string;
  timestamp: string;
  senderName: string;
  senderEmail: string;
  round: number;
  homeClubId: string;
  awayClubId: string;
  homePlayerIds: string[];
  awayPlayerIds: string[];
  homeSets: number;
  awaySets: number;
  sets: SetScore[];
  note: string;
}

export interface ResultCell {
  columnIndex: number;
  value: string | number;
}

export function cellsByHeader(headers: string[], values: Map<string, string | number>, sheetName: string): ResultCell[] {
  return [...values].map(([name, value]) => {
    const columnIndex = headers.indexOf(name);
    if (columnIndex < 0 || headers.lastIndexOf(name) !== columnIndex) {
      throw new Error(`${sheetName}の見出し「${name}」が存在しないか重複しています。`);
    }
    return { columnIndex, value };
  });
}

export function resultCells(headers: string[], result: ResultRow): ResultCell[] {
  if (result.homePlayerIds.length > 6 || result.awayPlayerIds.length > 6 || result.sets.length > 8) {
    throw new Error('結果速報の列数を超える選手またはセットが指定されました。');
  }
  const values = new Map<string, string | number>([
    ['試合ID', result.matchId],
    ['タイムスタンプ', result.timestamp],
    ['フォーム送信者', result.senderName],
    ['メールアドレス', result.senderEmail],
    ['節', result.round],
    ['ホームCID', result.homeClubId],
    ['アウェイCID', result.awayClubId],
    ['ホーム獲得セット数', result.homeSets],
    ['アウェイ獲得セット数', result.awaySets],
    ['備考', result.note]
  ]);
  for (let i = 0; i < 6; i++) {
    values.set(`ホーム選手${i + 1}`, result.homePlayerIds[i] ?? '');
    values.set(`アウェイ選手${i + 1}`, result.awayPlayerIds[i] ?? '');
  }
  for (let i = 0; i < 8; i++) {
    values.set(`🔴ホーム第${i + 1}セット得点`, result.sets[i]?.homePoints ?? '');
    values.set(`🔵アウェイ第${i + 1}セット得点`, result.sets[i]?.awayPoints ?? '');
  }
  return cellsByHeader(headers, values, '結果速報');
}

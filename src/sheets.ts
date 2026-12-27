import { resultCells } from './result-row.js';
import type { ResultRow } from './result-row.js';
import { submissionLogCells } from './submission-log.js';
import type { SubmissionLogRow } from './submission-log.js';
import { googleApiRequest } from './google-api.js';
import type { MasterPlayer } from './submission.js';

const sheetsApi = 'https://sheets.googleapis.com/v4/spreadsheets';

interface SheetProperties {
  sheetId: number;
  title: string;
  gridProperties?: { rowCount?: number };
}

interface SpreadsheetMetadata {
  sheets: { properties: SheetProperties }[];
}

interface SheetTable {
  properties: SheetProperties;
  headers: string[];
  rows: unknown[][];
}

function spreadsheetId(division: string): string {
  const key = division === 'yukshi' ? 'YUKSHI_SPREADSHEET_ID' : 'CHALLENGE_SPREADSHEET_ID';
  const value = process.env[key];
  if (!value) throw new Error(`${key}が設定されていません。`);
  return value;
}

function quotedSheet(sheetName: string): string {
  return `'${sheetName.replaceAll("'", "''")}'`;
}

function columnName(index: number): string {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    value--;
    result = String.fromCharCode(65 + value % 26) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function headerIndex(headers: string[], name: string, sheetName: string): number {
  const index = headers.indexOf(name);
  if (index < 0 || headers.lastIndexOf(name) !== index) {
    throw new Error(`${sheetName}の見出し「${name}」が存在しないか重複しています。`);
  }
  return index;
}

async function metadata(id: string): Promise<SpreadsheetMetadata> {
  return googleApiRequest('Google Sheets', `${sheetsApi}/${encodeURIComponent(id)}`, {
    params: { fields: 'sheets.properties(sheetId,title,gridProperties.rowCount)' }
  });
}

async function readTable(id: string, sheetName: string, properties: SheetProperties): Promise<SheetTable> {
  const result = await googleApiRequest<{ values?: unknown[][] }>(
    'Google Sheets',
    `${sheetsApi}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${quotedSheet(sheetName)}!A:ZZ`)}`,
    { params: { valueRenderOption: 'UNFORMATTED_VALUE' } }
  );
  const rows = result.values ?? [];
  const headerRow = rows[0];
  if (!headerRow) throw new Error(`${sheetName}に見出し行がありません。`);
  return { properties, headers: headerRow.map(value => String(value ?? '').trim()), rows };
}

async function getTable(id: string, sheetName: string): Promise<SheetTable> {
  const data = await metadata(id);
  const properties = data.sheets.find(sheet => sheet.properties.title === sheetName)?.properties;
  if (!properties) throw new Error(`「${sheetName}」タブが見つかりません。`);
  return readTable(id, sheetName, properties);
}

async function ensureRowExists(id: string, table: SheetTable, rowNumber: number): Promise<void> {
  const rowCount = table.properties.gridProperties?.rowCount ?? 0;
  if (rowNumber <= rowCount) return;
  await googleApiRequest('Google Sheets', `${sheetsApi}/${encodeURIComponent(id)}:batchUpdate`, {
    method: 'POST',
    data: {
      requests: [{
        appendDimension: {
          sheetId: table.properties.sheetId,
          dimension: 'ROWS',
          length: rowNumber - rowCount
        }
      }]
    }
  });
}

async function writeCells(
  id: string,
  table: SheetTable,
  sheetName: string,
  rowNumber: number,
  cells: { columnIndex: number; value: string | number }[]
): Promise<void> {
  await ensureRowExists(id, table, rowNumber);
  const data = cells.map(cell => ({
    range: `${quotedSheet(sheetName)}!${columnName(cell.columnIndex)}${rowNumber}`,
    values: [[cell.value]]
  }));
  await googleApiRequest('Google Sheets', `${sheetsApi}/${encodeURIComponent(id)}/values:batchUpdate`, {
    method: 'POST',
    data: { valueInputOption: 'RAW', data }
  });
}

function findUniqueRow(table: SheetTable, key: string, value: string, sheetName: string): number | undefined {
  const index = headerIndex(table.headers, key, sheetName);
  const matches: number[] = [];
  table.rows.slice(1).forEach((row, offset) => {
    if (row[index] === value) matches.push(offset + 2);
  });
  if (matches.length > 1) throw new Error(`${sheetName}に「${key}」が重複しています。`);
  return matches[0];
}

function appendRow(table: SheetTable): number {
  const lastDataRow = table.rows.reduce((last, row, offset) =>
    row.some(value => value !== '' && value !== null && value !== undefined) ? offset + 1 : last, 1);
  return lastDataRow + 1;
}

export async function writeResult(
  division: string,
  result: ResultRow,
  correction: '新規' | '訂正'
): Promise<void> {
  const id = spreadsheetId(division);
  const table = await getTable(id, '結果速報');
  const cells = resultCells(table.headers, result);
  const existingRow = findUniqueRow(table, '試合ID', result.matchId, '結果速報');
  if (existingRow) {
    const current = table.rows[existingRow - 1] ?? [];
    const alreadyApplied = cells.every(cell => {
      const value = current[cell.columnIndex];
      return cell.value === '' ? value === '' || value === undefined || value === null : value === cell.value;
    });
    if (alreadyApplied) return;
    if (correction === '新規') {
      throw new Error('新規送信の対象試合が処理中に追加されたため、結果速報を更新しませんでした。');
    }
  } else if (correction === '訂正') {
    throw new Error('訂正対象の結果速報行が見つからなくなりました。');
  }
  const rowNumber = existingRow ?? appendRow(table);
  await writeCells(id, table, '結果速報', rowNumber, cells);
}

export async function resultExists(division: string, matchId: string): Promise<boolean> {
  const table = await getTable(spreadsheetId(division), '結果速報');
  return findUniqueRow(table, '試合ID', matchId, '結果速報') !== undefined;
}

export async function writeSubmissionLog(
  division: string,
  log: SubmissionLogRow
): Promise<void> {
  const id = spreadsheetId(division);
  const table = await getTable(id, '結果受付');
  const cells = submissionLogCells(table.headers, log);
  const existingRow = findUniqueRow(table, 'submissionId', log.submissionId, '結果受付');
  const rowNumber = existingRow ?? appendRow(table);
  await writeCells(id, table, '結果受付', rowNumber, cells);
}

export interface FormFlags {
  jsonUpdate: 'ON' | 'OFF';
  discordPost: 'ON' | 'OFF';
}

export function areFormFlagsEnabled(flags: FormFlags): boolean {
  return flags.jsonUpdate === 'ON' && flags.discordPost === 'ON';
}

export async function readFormFlags(division: string): Promise<FormFlags> {
  const id = spreadsheetId(division);
  const table = await getTable(id, 'フォーム設定');
  const keyIndex = headerIndex(table.headers, 'キー', 'フォーム設定');
  const valueIndex = headerIndex(table.headers, '値', 'フォーム設定');
  const readFlag = (key: string): 'ON' | 'OFF' => {
    const rows = table.rows.slice(1).filter(row => row[keyIndex] === key);
    if (rows.length !== 1) throw new Error(`フォーム設定「${key}」が存在しないか重複しています。`);
    const flagRow = rows[0];
    if (!flagRow) throw new Error(`フォーム設定「${key}」を読み取れません。`);
    const value = String(flagRow[valueIndex] ?? '').trim().toUpperCase();
    if (value !== 'ON' && value !== 'OFF') throw new Error(`フォーム設定「${key}」の値が不正です。`);
    return value;
  };
  return { jsonUpdate: readFlag('json_update'), discordPost: readFlag('discord_post') };
}

export interface GameVerification {
  result: ResultRow;
  homePlayerNames: string[];
  awayPlayerNames: string[];
}

export async function verifyGame(division: string, expected: GameVerification): Promise<void> {
  const id = spreadsheetId(division);
  const table = await getTable(id, 'Game');
  const rowNumber = findUniqueRow(table, 'GID', expected.result.matchId, 'Game');
  if (!rowNumber) throw new Error(`Gameに試合ID「${expected.result.matchId}」が見つかりません。`);
  const row = table.rows[rowNumber - 1] ?? [];
  const read = (name: string): unknown => row[headerIndex(table.headers, name, 'Game')];
  const requireEqual = (name: string, value: unknown) => {
    const actual = read(name);
    if (value === '' && (actual === '' || actual === undefined || actual === null)) return;
    if (actual !== value) throw new Error(`Gameの「${name}」が結果速報と一致しません。`);
  };

  requireEqual('HSN', expected.result.homeSets);
  requireEqual('ASN', expected.result.awaySets);
  requireEqual('HPS', expected.result.sets.reduce((sum, set) => sum + set.homePoints, 0));
  requireEqual('APS', expected.result.sets.reduce((sum, set) => sum + set.awayPoints, 0));
  for (let index = 0; index < 8; index++) {
    requireEqual(`HS${index + 1}`, expected.result.sets[index]?.homePoints ?? '');
    requireEqual(`AS${index + 1}`, expected.result.sets[index]?.awayPoints ?? '');
    requireEqual(`ホーム選手${index + 1}`, expected.homePlayerNames[index] ?? '');
    requireEqual(`アウェイ選手${index + 1}`, expected.awayPlayerNames[index] ?? '');
  }
  requireEqual('HOME_PLAYERS_ID', expected.result.homePlayerIds.join(','));
  requireEqual('AWAY_PLAYERS_ID', expected.result.awayPlayerIds.join(','));

  const errorValues = row.filter(value => typeof value === 'string' &&
    /^#(REF!|VALUE!|N\/A|NAME\?|ERROR!|DIV\/0!|NUM!|NULL!)/.test(value));
  if (errorValues.length) throw new Error('Gameに数式エラーがあります。');
}

export function playerNames(players: MasterPlayer[], ids: string[]): string[] {
  return ids.map(id => {
    const player = players.find(item => item.pid === id);
    if (!player) throw new Error(`選手ID「${id}」がマスターデータにありません。`);
    return player.playerName;
  });
}

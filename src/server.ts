import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { processSubmission } from './submission-service.js';
import { SubmissionConflictError, SubmissionInputError } from './submission.js';
import { isMasterPlayer, isScheduleMatch } from './submission.js';
import type { SubmissionMaster } from './submission.js';

const season = process.env.CURRENT_SEASON || '2026-27';
const masterUrl = 'https://storage.googleapis.com/molkkyprime-hp/';
let cached: { until: number; data: SubmissionMaster } | undefined;

async function masterData(): Promise<SubmissionMaster> {
  if (cached && cached.until > Date.now()) return cached.data;
  const responses = await Promise.all(['schedulePage.json', 'playerPage.json'].map(name => fetch(masterUrl + name)));
  if (responses.some(response => !response.ok)) throw new Error('公式マスターデータを取得できませんでした。');
  const [scheduleValue, playerValue] = await Promise.all(responses.map(response => response.json() as Promise<unknown>));
  if (!isRecord(scheduleValue) || !isRecord(playerValue) ||
      !Array.isArray(scheduleValue.scheduleYksi) || !Array.isArray(scheduleValue.scheduleKaksi) ||
      !Array.isArray(playerValue.playerInfo)) {
    throw new Error('公式マスターデータの形式が不正です。');
  }
  const scheduleYksi = scheduleValue.scheduleYksi.filter(isScheduleMatch);
  const scheduleKaksi = scheduleValue.scheduleKaksi.filter(isScheduleMatch);
  const players = playerValue.playerInfo.filter(isMasterPlayer);
  if (scheduleYksi.length !== scheduleValue.scheduleYksi.length ||
      scheduleKaksi.length !== scheduleValue.scheduleKaksi.length ||
      players.length !== playerValue.playerInfo.length) {
    throw new Error('公式マスターデータの形式が不正です。');
  }
  const data: SubmissionMaster = {
    season,
    scheduleYksi,
    scheduleKaksi,
    players
  };
  cached = { data, until: Date.now() + 180_000 };
  return data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonResponse(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  }).end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 32_768) {
      const error = new Error('送信内容が大きすぎます。') as Error & { statusCode: number };
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new SubmissionInputError('送信内容のJSON形式が不正です。');
  }
}

export async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('ok');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/meta') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(await masterData()));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/submissions') {
      const result = await processSubmission(await readJsonBody(req), await masterData());
      jsonResponse(res, result.status === '処理中' ? 202 : 200, result);
      return;
    }
    const files: Record<string, [string, string]> = {
      '/': ['public/index.html', 'text/html'],
      '/style.css': ['public/style.css', 'text/css'],
      '/app.js': ['dist/app.js', 'text/javascript'],
      '/validation.js': ['dist/validation.js', 'text/javascript']
    };
    const file = files[url.pathname];
    if (req.method !== 'GET' || !file) {
      res.writeHead(404).end('Not found');
      return;
    }
    const content = await readFile(join(process.cwd(), file[0]));
    res.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8` }).end(content);
  } catch (error) {
    const statusCode = error instanceof SubmissionInputError || error instanceof SubmissionConflictError
      ? error.statusCode
      : typeof error === 'object' && error !== null && 'statusCode' in error &&
        typeof error.statusCode === 'number' ? error.statusCode : 500;
    const message = statusCode < 500 && error instanceof Error
      ? error.message
      : '受付処理に失敗しました。内容を保持したまま、時間をおいて再度お試しください。';
    if (statusCode >= 500) console.error(error instanceof Error ? error.message : '受付処理に失敗しました。');
    if (!res.headersSent) jsonResponse(res, statusCode, { error: message });
    else res.end();
  }
}

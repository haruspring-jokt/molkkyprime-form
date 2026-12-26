import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const season = process.env.CURRENT_SEASON || '2026-27';
const masterUrl = 'https://storage.googleapis.com/molkkyprime-hp/';
let cached: { until: number; data: unknown } | undefined;

async function masterData(): Promise<unknown> {
  if (cached && cached.until > Date.now()) return cached.data;
  const responses = await Promise.all(['schedulePage.json', 'playerPage.json'].map(name => fetch(masterUrl + name)));
  if (responses.some(response => !response.ok)) throw new Error('公式マスターデータを取得できませんでした。');
  const [schedule, players] = await Promise.all(responses.map(response => response.json())) as [
    { scheduleYksi: unknown[]; scheduleKaksi: unknown[] },
    { playerInfo: unknown[] }
  ];
  if (!Array.isArray(schedule.scheduleYksi) || !Array.isArray(schedule.scheduleKaksi) || !Array.isArray(players.playerInfo)) {
    throw new Error('公式マスターデータの形式が不正です。');
  }
  const data = { season, scheduleYksi: schedule.scheduleYksi, scheduleKaksi: schedule.scheduleKaksi, players: players.playerInfo };
  cached = { data, until: Date.now() + 180_000 };
  return data;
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
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' })
        .end(JSON.stringify({ error: '仮実装のため送信・シートへの書き込みはできません。入力内容は保持されています。' }));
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
    console.error(error instanceof Error ? error.message : 'サーバーエラー');
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'データを取得できませんでした。時間をおいて再度お試しください。' }));
  }
}

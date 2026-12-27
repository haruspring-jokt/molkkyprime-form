import type { GoogleAuth } from 'google-auth-library';
import { createGoogleAuth } from './google-auth.js';

type GoogleClient = Awaited<ReturnType<GoogleAuth['getClient']>>;

export class GoogleApiError extends Error {
  readonly service: string;
  readonly statusCode: number | undefined;

  constructor(
    service: string,
    statusCode: number | undefined
  ) {
    super(`${service} APIへの接続に失敗しました${statusCode ? `（HTTP ${statusCode}）` : ''}。`);
    this.service = service;
    this.statusCode = statusCode;
    this.name = 'GoogleApiError';
  }
}

let clientPromise: Promise<GoogleClient> | undefined;

async function googleClient(): Promise<GoogleClient> {
  clientPromise ??= createGoogleAuth().then(auth => auth.getClient());
  return clientPromise;
}

function responseStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error) ||
      typeof error.response !== 'object' || error.response === null ||
      !('status' in error.response) || typeof error.response.status !== 'number') {
    return undefined;
  }
  return error.response.status;
}

function retryDelay(error: unknown, attempt: number): number {
  if (typeof error === 'object' && error !== null && 'response' in error &&
      typeof error.response === 'object' && error.response !== null && 'headers' in error.response &&
      typeof error.response.headers === 'object' && error.response.headers !== null &&
      'get' in error.response.headers && typeof error.response.headers.get === 'function') {
    const header = error.response.headers.get('retry-after');
    const retryAfter = Number(header);
    if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
    const retryAt = Date.parse(String(header));
    if (Number.isFinite(retryAt)) return Math.max(0, retryAt - Date.now());
  }
  return 1000 * 2 ** attempt;
}

export async function googleApiRequest<T>(
  service: string,
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    params?: Record<string, string>;
    data?: unknown;
  } = {}
): Promise<T> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const client = await googleClient();
      const response = await client.request<T>({ url, ...options });
      return response.data;
    } catch (error) {
      const statusCode = responseStatus(error);
      if (statusCode !== 429 || attempt === 5) throw new GoogleApiError(service, statusCode);
      await new Promise(resolve => setTimeout(resolve, retryDelay(error, attempt)));
    }
  }
  throw new GoogleApiError(service, 429);
}

import { notifyError } from './toastStore';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly url?: string;
  public readonly method?: string;
  public readonly notified: boolean;

  constructor(
    message: string,
    status: number,
    code?: string,
    extra: { url?: string; method?: string; notified?: boolean } = {}
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.url = extra.url;
    this.method = extra.method;
    this.notified = Boolean(extra.notified);
  }
}

export interface ApiRequestOptions extends RequestInit {
  silent?: boolean;
}

export async function apiRequest<T>(url: string, options: ApiRequestOptions = {}): Promise<T> {
  const { silent = false, ...fetchOptions } = options;
  const method = (fetchOptions.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    ...(fetchOptions.headers as Record<string, string> | undefined)
  };
  if (fetchOptions.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  let resp: Response;
  try {
    resp = await fetch(url, {
      credentials: 'include',
      ...fetchOptions,
      headers
    });
  } catch {
    const err = new ApiError(
      '无法连接到后端服务，请检查服务是否已启动或网络连接',
      0,
      'NETWORK_ERROR',
      { url, method, notified: !silent }
    );
    if (!silent) {
      notifyError(err.message, '网络连接失败', `${method} ${url}`);
    }
    throw err;
  }

  const isJson = resp.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await resp.json() : await resp.text();
  if (!resp.ok) {
    let errMsg: string;
    if (typeof data === 'object' && data && 'error' in data) {
      errMsg = String((data as { error: string }).error);
    } else if (typeof data === 'string' && data.trim().length > 0) {
      errMsg = data.trim().slice(0, 400);
    } else {
      errMsg = `请求失败 (HTTP ${resp.status})`;
    }
    const code = typeof data === 'object' && data && 'code' in data ? String((data as { code: string }).code) : undefined;
    if (!silent) {
      notifyError(errMsg, `接口请求失败 (HTTP ${resp.status})`, `${method} ${url}`);
    }
    throw new ApiError(errMsg, resp.status, code, { url, method, notified: !silent });
  }
  return data as T;
}

export function reportError(err: unknown, fallbackMessage = '操作失败'): void {
  if (err instanceof ApiError && err.notified) {
    return;
  }
  notifyError(err instanceof Error ? err.message : fallbackMessage, '操作失败');
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

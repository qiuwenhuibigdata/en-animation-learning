import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AppDatabase } from '../db/database.js';
import { parseMediaEntries, type ParsedSeries, type RawMediaFile } from './libraryParser.js';

export const BAIDU_USER_AGENT = 'pan.baidu.com';

export interface BaiduFileMeta {
  fs_id: number;
  path: string;
  filename: string;
  size: number;
  dlink?: string;
  thumbs?: {
    icon?: string;
    url1?: string;
    url2?: string;
    url3?: string;
  };
}

export interface BaiduListItem {
  fs_id: number;
  path: string;
  server_filename: string;
  size: number;
  isdir: number;
  thumbs?: {
    icon?: string;
    url1?: string;
    url2?: string;
    url3?: string;
  };
}

export interface BaiduListResponse {
  errno?: number;
  errmsg?: string;
  list?: BaiduListItem[];
}

export class BaiduApiError extends Error {
  public readonly errno: number;

  constructor(message: string, errno: number) {
    super(message);
    this.errno = errno;
  }
}

export function normalizeNetdiskDir(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, '/');
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const collapsed = withLeading.replace(/\/+/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

export function formatBaiduError(errno: number, errmsg?: string, pathTried?: string): string {
  const target = pathTried ? `「${pathTried}」` : '目标路径';
  if (errno === 20020 || errno === 31045) {
    return `百度网盘无权访问${target} (errno=${errno})：普通个人开发者应用若未获批「全盘读写权限」，默认仅能读取「我的应用数据」沙箱目录（路径为 /apps/<你的应用目录名>）。请点下方「浏览网盘目录」确认实际可访问路径，或将动画移动到 /apps/<应用目录名>/ 下。`;
  }
  if (errno === -9 || errno === 31066) {
    return `网盘目录${target}不存在 (errno=${errno})：请检查路径拼写与大小写，或点「浏览网盘目录」直接点选文件夹。`;
  }
  if (errno === -6 || errno === 110 || errno === 111) {
    return `百度网盘授权已失效 (errno=${errno})：请重新点击「去百度授权」完成绑定。`;
  }
  if (errno === 31034) {
    return `百度网盘接口请求频率过高 (errno=31034)，请稍等几秒后重试。`;
  }
  return `扫描百度网盘目录失败 (errno=${errno}): ${errmsg || '请检查目录路径是否存在以及权限是否完整'}`;
}

export class BaiduNetdiskProvider {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public getCredentials(): { appKey: string; secretKey: string; redirectUri: string } {
    return {
      appKey: this.db.getSetting('baidu_app_key').trim(),
      secretKey: this.db.getSetting('baidu_secret_key').trim(),
      redirectUri: this.db.getSetting('baidu_redirect_uri', 'oob').trim() || 'oob'
    };
  }

  public isConnected(): boolean {
    const token = this.db.getSetting('baidu_access_token').trim();
    return token.length > 0;
  }

  public getAuthorizeUrl(customRedirectUri?: string): string {
    const { appKey, redirectUri } = this.getCredentials();
    if (!appKey) {
      throw new Error('请先填写百度网盘开放平台的 AppKey 与 SecretKey');
    }
    const targetRedirect = customRedirectUri || redirectUri || 'oob';
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: appKey,
      redirect_uri: targetRedirect,
      scope: 'basic,netdisk',
      display: 'page'
    });
    return `https://openapi.baidu.com/oauth/2.0/authorize?${params.toString()}`;
  }

  public async exchangeAuthorizationCode(code: string, customRedirectUri?: string): Promise<{ expiresAt: number }> {
    const { appKey, secretKey, redirectUri } = this.getCredentials();
    if (!appKey || !secretKey) {
      throw new Error('缺少 AppKey 或 SecretKey');
    }
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      code: code.trim(),
      client_id: appKey,
      client_secret: secretKey,
      redirect_uri: customRedirectUri || redirectUri || 'oob'
    });

    const resp = await fetch(`https://openapi.baidu.com/oauth/2.0/token?${params.toString()}`);
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };

    if (!resp.ok || !data.access_token) {
      throw new Error(`百度授权换取 Token 失败: ${data.error_description || data.error || resp.statusText}`);
    }

    const expiresAt = Date.now() + (data.expires_in ?? 2592000) * 1000;
    this.db.setSetting('baidu_access_token', data.access_token);
    if (data.refresh_token) {
      this.db.setSetting('baidu_refresh_token', data.refresh_token);
    }
    this.db.setSetting('baidu_token_expires_at', String(expiresAt));
    return { expiresAt };
  }

  public async ensureValidAccessToken(): Promise<string> {
    const accessToken = this.db.getSetting('baidu_access_token').trim();
    const refreshToken = this.db.getSetting('baidu_refresh_token').trim();
    const expiresAt = Number(this.db.getSetting('baidu_token_expires_at', '0'));

    if (!accessToken) {
      throw new Error('尚未绑定百度网盘账号，请先在家长后台完成 OAuth 授权');
    }

    // Refresh proactively when within 24 hours of expiry
    const oneDayMs = 24 * 60 * 60 * 1000;
    if (refreshToken && expiresAt > 0 && Date.now() > expiresAt - oneDayMs) {
      const { appKey, secretKey } = this.getCredentials();
      if (appKey && secretKey) {
        const params = new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: appKey,
          client_secret: secretKey
        });
        const resp = await fetch(`https://openapi.baidu.com/oauth/2.0/token?${params.toString()}`);
        const data = (await resp.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (resp.ok && data.access_token) {
          const newExpiresAt = Date.now() + (data.expires_in ?? 2592000) * 1000;
          this.db.setSetting('baidu_access_token', data.access_token);
          if (data.refresh_token) {
            this.db.setSetting('baidu_refresh_token', data.refresh_token);
          }
          this.db.setSetting('baidu_token_expires_at', String(newExpiresAt));
          return data.access_token;
        }
      }
    }

    return accessToken;
  }

  public async listDirectoryPage(dir: string, start = 0, limit = 1000, accessTokenOverride?: string): Promise<BaiduListResponse> {
    const accessToken = accessTokenOverride ?? (await this.ensureValidAccessToken());
    const normalizedDir = normalizeNetdiskDir(dir);
    const params = new URLSearchParams({
      method: 'list',
      dir: normalizedDir,
      order: 'name',
      start: String(start),
      limit: String(limit),
      web: '1',
      access_token: accessToken
    });
    const resp = await fetch(`https://pan.baidu.com/rest/2.0/xpan/file?${params.toString()}`, {
      headers: { 'User-Agent': BAIDU_USER_AGENT }
    });
    const data = (await resp.json()) as BaiduListResponse;
    if (data.errno && data.errno !== 0) {
      throw new BaiduApiError(formatBaiduError(data.errno, data.errmsg, normalizedDir), data.errno);
    }
    return data;
  }

  public async listSubdirectories(dir: string): Promise<{ dir: string; folders: Array<{ name: string; path: string }>; fileCount: number }> {
    const normalizedDir = normalizeNetdiskDir(dir);
    const data = await this.listDirectoryPage(normalizedDir, 0, 200);
    const items = data.list ?? [];
    const folders: Array<{ name: string; path: string }> = [];
    let fileCount = 0;

    for (const item of items) {
      if (item.isdir === 1) {
        folders.push({ name: item.server_filename, path: item.path });
      } else {
        fileCount++;
      }
    }

    folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { dir: normalizedDir, folders, fileCount };
  }

  public async listAllLibrarySeries(rootPath: string): Promise<{
    series: ParsedSeries[];
    fsIdByPath: Map<string, string>;
    thumbByFsId: Map<string, string>;
  }> {
    const accessToken = await this.ensureValidAccessToken();
    const normalizedRoot = normalizeNetdiskDir(rootPath);
    const rawFiles: RawMediaFile[] = [];
    const fsIdByPath = new Map<string, string>();
    const thumbByFsId = new Map<string, string>();

    // Use standard xpan/file?method=list with BFS traversal instead of xpan/multimedia?method=listall
    // because personal developer apps frequently receive errno=20020 on multimedia/listall.
    const queue: string[] = [normalizedRoot];
    const visited = new Set<string>();
    const maxFolders = 500;
    const pageLimit = 1000;
    let folderRequests = 0;

    while (queue.length > 0 && visited.size < maxFolders) {
      const currentDir = queue.shift()!;
      if (visited.has(currentDir)) continue;
      visited.add(currentDir);

      let start = 0;
      let hasMorePages = true;

      while (hasMorePages) {
        if (folderRequests > 0) {
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        folderRequests++;

        const data = await this.listDirectoryPage(currentDir, start, pageLimit, accessToken);
        const items = data.list ?? [];

        for (const item of items) {
          if (item.isdir === 1) {
            const subPath = normalizeNetdiskDir(item.path);
            if (!visited.has(subPath)) {
              queue.push(subPath);
            }
          } else {
            const fsId = String(item.fs_id);
            rawFiles.push({
              path: item.path,
              sizeBytes: item.size ?? 0,
              fsId
            });
            fsIdByPath.set(item.path, fsId);
            const thumb = item.thumbs?.url3 || item.thumbs?.url2 || item.thumbs?.url1;
            if (thumb) {
              thumbByFsId.set(fsId, thumb);
            }
          }
        }

        if (items.length >= pageLimit) {
          start += items.length;
        } else {
          hasMorePages = false;
        }
      }
    }

    const series = parseMediaEntries(normalizedRoot, rawFiles);
    return { series, fsIdByPath, thumbByFsId };
  }

  public async fetchFileMetas(fsIds: string[]): Promise<Map<string, BaiduFileMeta>> {
    const result = new Map<string, BaiduFileMeta>();
    if (fsIds.length === 0) return result;
    const accessToken = await this.ensureValidAccessToken();

    // Baidu filemetas supports up to 100 fsids per request
    for (let i = 0; i < fsIds.length; i += 100) {
      const batch = fsIds.slice(i, i + 100).map((id) => Number(id)).filter((n) => Number.isFinite(n));
      if (batch.length === 0) continue;

      const params = new URLSearchParams({
        method: 'filemetas',
        fsids: JSON.stringify(batch),
        dlink: '1',
        thumb: '1',
        access_token: accessToken
      });
      const resp = await fetch(`https://pan.baidu.com/rest/2.0/xpan/multimedia?${params.toString()}`, {
        headers: { 'User-Agent': BAIDU_USER_AGENT }
      });
      const data = (await resp.json()) as { errno?: number; errmsg?: string; list?: BaiduFileMeta[] };
      if (data.errno && data.errno !== 0) {
        if (fsIds.length === 1) {
          throw new BaiduApiError(formatBaiduError(data.errno, data.errmsg), data.errno);
        }
        continue;
      }
      if (Array.isArray(data.list)) {
        for (const meta of data.list) {
          result.set(String(meta.fs_id), meta);
        }
      }
    }
    return result;
  }

  public async fetchDownloadResponse(fsId: string, rangeHeader?: string): Promise<Response> {
    const accessToken = await this.ensureValidAccessToken();
    const metas = await this.fetchFileMetas([fsId]);
    const meta = metas.get(fsId);
    if (!meta?.dlink) {
      throw new Error(`无法获取网盘文件下载链接 (fs_id=${fsId})`);
    }
    const initialUrl = `${meta.dlink}&access_token=${encodeURIComponent(accessToken)}`;
    return this.followRedirectsWithBaiduHeaders(initialUrl, rangeHeader);
  }

  public async followRedirectsWithBaiduHeaders(url: string, rangeHeader?: string, maxRedirects = 5): Promise<Response> {
    let currentUrl = url;
    for (let i = 0; i <= maxRedirects; i++) {
      const headers: Record<string, string> = {
        'User-Agent': BAIDU_USER_AGENT
      };
      if (rangeHeader) {
        headers.Range = rangeHeader;
      }
      const resp = await fetch(currentUrl, {
        headers,
        redirect: 'manual'
      });
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) return resp;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      return resp;
    }
    throw new Error('百度网盘下载重定向次数过多');
  }

  public async downloadFileToDisk(fsId: string, destPath: string): Promise<void> {
    const resp = await this.fetchDownloadResponse(fsId);
    if (!resp.ok || !resp.body) {
      throw new Error(`下载网盘文件失败: HTTP ${resp.status}`);
    }
    const tmpPath = `${destPath}.part`;
    const nodeStream = Readable.fromWeb(resp.body as unknown as import('node:stream/web').ReadableStream);
    const writeStream = fs.createWriteStream(tmpPath);
    await pipeline(nodeStream, writeStream);
    fs.renameSync(tmpPath, destPath);
  }
}

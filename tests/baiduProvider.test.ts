import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppDatabase } from '../server/db/database.js';
import { BaiduApiError, BaiduNetdiskProvider } from '../server/providers/baiduNetdiskProvider.js';

describe('BaiduNetdiskProvider xpan/file?method=list traversal & error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recursively scans nested directories using xpan/file?method=list and preserves fs_id & thumbnails', async () => {
    const db = new AppDatabase(':memory:');
    db.setSetting('baidu_access_token', 'test-token');
    const provider = new BaiduNetdiskProvider(db);

    const calledUrls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      calledUrls.push(url);
      const parsed = new URL(url);
      const dir = parsed.searchParams.get('dir');

      let list: unknown[] = [];
      if (dir === '/倾听者/A开放平台') {
        list = [
          { fs_id: 10, path: '/倾听者/A开放平台/Level 1', server_filename: 'Level 1', size: 0, isdir: 1 }
        ];
      } else if (dir === '/倾听者/A开放平台/Level 1') {
        list = [
          { fs_id: 20, path: '/倾听者/A开放平台/Level 1/Peppa Pig', server_filename: 'Peppa Pig', size: 0, isdir: 1 }
        ];
      } else if (dir === '/倾听者/A开放平台/Level 1/Peppa Pig') {
        list = [
          {
            fs_id: 301,
            path: '/倾听者/A开放平台/Level 1/Peppa Pig/S01E01 Muddy Puddles.mp4',
            server_filename: 'S01E01 Muddy Puddles.mp4',
            size: 123456,
            isdir: 0,
            thumbs: { url3: 'https://thumb.baidu.test/301.jpg' }
          },
          {
            fs_id: 302,
            path: '/倾听者/A开放平台/Level 1/Peppa Pig/S01E01 Muddy Puddles.srt',
            server_filename: 'S01E01 Muddy Puddles.srt',
            size: 2048,
            isdir: 0
          }
        ];
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({ errno: 0, list })
      } as Response;
    }));

    const result = await provider.listAllLibrarySeries('/倾听者/A开放平台');

    // Must use xpan/file?method=list and NOT xpan/multimedia?method=listall
    expect(calledUrls.length).toBe(3);
    for (const u of calledUrls) {
      expect(u).toContain('/rest/2.0/xpan/file');
      expect(u).toContain('method=list');
      expect(u).not.toContain('method=listall');
    }

    expect(result.series).toHaveLength(1);
    expect(result.series[0].level).toBe(1);
    expect(result.series[0].title).toBe('Peppa Pig');
    expect(result.series[0].episodes[0].fsId).toBe('301');
    expect(result.series[0].episodes[0].subtitleSourcePath).toBe('/倾听者/A开放平台/Level 1/Peppa Pig/S01E01 Muddy Puddles.srt');
    expect(result.thumbByFsId.get('301')).toBe('https://thumb.baidu.test/301.jpg');

    db.close();
  });

  it('throws clear Chinese guidance including /apps/ hint when Baidu returns errno=20020', async () => {
    const db = new AppDatabase(':memory:');
    db.setSetting('baidu_access_token', 'test-token');
    const provider = new BaiduNetdiskProvider(db);

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ errno: 20020, errmsg: 'not authorized' })
    }) as Response));

    await expect(provider.listAllLibrarySeries('/倾听者/A开放平台')).rejects.toThrow(/errno=20020/);
    await expect(provider.listSubdirectories('/')).rejects.toMatchObject({
      name: 'Error',
      errno: 20020
    });
    await expect(provider.listSubdirectories('/')).rejects.toBeInstanceOf(BaiduApiError);
    await expect(provider.listSubdirectories('/')).rejects.toThrow(/\/apps\//);

    db.close();
  });
});

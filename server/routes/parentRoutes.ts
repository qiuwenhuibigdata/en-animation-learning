import { Router } from 'express';
import { getTodayDateString, hashSecret, type AppDatabase, type EpisodeRow } from '../db/database.js';
import type { AiStudyPackService } from '../media/aiStudyPackService.js';
import type { MediaCacheWorker } from '../media/cacheWorker.js';
import type { WhisperSubtitleService } from '../media/whisperSubtitleService.js';
import { BaiduApiError, type BaiduNetdiskProvider } from '../providers/baiduNetdiskProvider.js';
import type { LibrarySyncService } from '../services/librarySyncService.js';
import type { QuestService } from '../services/questService.js';

export function createParentRoutes(
  db: AppDatabase,
  quests: QuestService,
  syncService: LibrarySyncService,
  baidu: BaiduNetdiskProvider,
  cacheWorker: MediaCacheWorker,
  whisper: WhisperSubtitleService,
  aiPacks: AiStudyPackService
): Router {
  const router = Router();

  router.get('/dashboard', (_req, res) => {
    const today = getTodayDateString();
    const dailyQuests = quests.ensureDailyQuests(today, false);
    const screenTime = quests.getScreenTimeStatus();
    const stats = quests.getInputStats();
    const cache = cacheWorker.getStatus();
    const storageMode = db.getSetting('storage_mode', 'local');

    const recentLogs = db.db.prepare(`
      SELECT * FROM study_logs ORDER BY log_date DESC LIMIT 7
    `).all();

    const series = db.db.prepare(`
      SELECT * FROM series WHERE storage_mode = ? ORDER BY level ASC, title ASC
    `).all(storageMode);

    const episodes = db.db.prepare(`
      SELECT e.*, s.title AS series_title, s.level AS series_level
      FROM episodes e
      JOIN series s ON s.id = e.series_id
      WHERE e.storage_mode = ?
      ORDER BY s.level ASC, s.title ASC, e.episode_num ASC
    `).all(storageMode) as unknown as Array<EpisodeRow & { series_title: string; series_level: number }>;

    const aiPackSummaries = db.db.prepare(`
      SELECT episode_id, key_words_json, quiz_questions_json FROM episode_ai_packs
    `).all() as Array<{ episode_id: number; key_words_json: string; quiz_questions_json: string }>;
    const aiPackMap = new Map(aiPackSummaries.map((p) => [
      p.episode_id,
      {
        wordCount: (JSON.parse(p.key_words_json) as unknown[]).length,
        quizCount: (JSON.parse(p.quiz_questions_json) as unknown[]).length
      }
    ]));

    res.json({
      today,
      quests: dailyQuests,
      screenTime,
      stats,
      recentLogs: [...recentLogs].reverse(),
      cache,
      baidu: {
        connected: baidu.isConnected(),
        appKeyConfigured: Boolean(db.getSetting('baidu_app_key').trim()),
        appKey: db.getSetting('baidu_app_key'),
        redirectUri: db.getSetting('baidu_redirect_uri', 'oob'),
        rootPath: db.getSetting('baidu_root_path', '/英语动画'),
        expiresAt: Number(db.getSetting('baidu_token_expires_at', '0'))
      },
      llm: {
        baseUrl: db.getSetting('llm_api_base_url', ''),
        apiKeyConfigured: Boolean(db.getSetting('llm_api_key', '').trim()),
        model: db.getSetting('llm_model', 'deepseek-chat')
      },
      immersion: {
        preset: db.getSetting('immersion_preset', 'standard'),
        morningEnabled: db.getSetting('immersion_morning_enabled', '1') === '1',
        morningMin: Number(db.getSetting('immersion_morning_min', '10')),
        afternoonEnabled: db.getSetting('immersion_afternoon_enabled', '1') === '1',
        afternoonMin: Number(db.getSetting('immersion_afternoon_min', '15')),
        bedtimeEnabled: db.getSetting('immersion_bedtime_enabled', '1') === '1',
        bedtimeMin: Number(db.getSetting('immersion_bedtime_min', '15')),
        fallbackSeriesId: db.getSetting('immersion_fallback_series_id', '')
      },
      settings: {
        storage_mode: storageMode,
        local_media_root: db.getSetting('local_media_root'),
        baidu_root_path: db.getSetting('baidu_root_path', '/英语动画'),
        daily_screen_limit_min: Number(db.getSetting('daily_screen_limit_min', '30')),
        curfew_enabled: db.getSetting('curfew_enabled', '0') === '1',
        curfew_start: db.getSetting('curfew_start', '21:30'),
        curfew_end: db.getSetting('curfew_end', '07:00'),
        default_subtitle_mode: db.getSetting('default_subtitle_mode', 'hidden'),
        auto_quest_enabled: db.getSetting('auto_quest_enabled', '1') === '1',
        require_family_password: db.getSetting('require_family_password', '0') === '1',
        cache_max_gb: Number(db.getSetting('cache_max_gb', '20')),
        whisper_api_base_url: db.getSetting('whisper_api_base_url', ''),
        whisper_api_key_configured: Boolean(db.getSetting('whisper_api_key', '').trim()),
        whisper_model: db.getSetting('whisper_model', 'whisper-large-v3')
      },
      series,
      episodes: episodes.map((e) => ({
        ...e,
        hasSubtitles: Boolean(e.cached_vtt_path || e.subtitle_source_path),
        hasCachedCache: Boolean(
          e.cached_video_path ||
          e.cached_audio_path ||
          e.cached_thumb_path ||
          e.cache_status === 'ready' ||
          e.cache_status === 'audio_only_cached' ||
          e.cache_status === 'queued' ||
          e.cache_status === 'failed'
        ),
        hasCachedSubtitle: Boolean(e.cached_vtt_path),
        hasAiPack: aiPackMap.has(e.id),
        aiPackWordCount: aiPackMap.get(e.id)?.wordCount ?? 0,
        aiPackQuizCount: aiPackMap.get(e.id)?.quizCount ?? 0,
        audioTracks: e.audio_tracks_json ? JSON.parse(e.audio_tracks_json) : []
      }))
    });
  });

  router.post('/quests', (req, res) => {
    const {
      taskDate = getTodayDateString(),
      episodeId,
      taskType = 'watch_new'
    } = (req.body ?? {}) as { taskDate?: string; episodeId?: number; taskType?: string };

    if (!episodeId) {
      res.status(400).json({ error: '请选择要加入任务的剧集' });
      return;
    }

    const maxOrder = (db.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM daily_tasks WHERE task_date = ?').get(taskDate) as { m: number }).m;
    db.db.prepare(`
      INSERT OR IGNORE INTO daily_tasks (task_date, task_type, episode_id, sort_order)
      VALUES (?, ?, ?, ?)
    `).run(taskDate, taskType, episodeId, maxOrder + 1);

    cacheWorker.enqueue(episodeId, true);
    res.status(201).json({ quests: quests.getDailyTasks(taskDate) });
  });

  router.delete('/quests/:id', (req, res) => {
    db.db.prepare('DELETE FROM daily_tasks WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true, quests: quests.getDailyTasks() });
  });

  router.post('/quests/bonus-time', (req, res) => {
    const minutes = Math.max(1, Math.min(120, Number((req.body as { minutes?: number })?.minutes ?? 15)));
    const today = getTodayDateString();
    db.getOrCreateStudyLog(today);
    db.db.prepare('UPDATE study_logs SET bonus_screen_minutes = bonus_screen_minutes + ? WHERE log_date = ?').run(minutes, today);
    res.json({ ok: true, screenTime: quests.getScreenTimeStatus() });
  });

  router.put('/settings', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;

    const simpleMappings: Array<[string, string]> = [
      ['storage_mode', 'storage_mode'],
      ['baidu_root_path', 'baidu_root_path'],
      ['baidu_app_key', 'baidu_app_key'],
      ['baidu_redirect_uri', 'baidu_redirect_uri'],
      ['daily_screen_limit_min', 'daily_screen_limit_min'],
      ['curfew_start', 'curfew_start'],
      ['curfew_end', 'curfew_end'],
      ['default_subtitle_mode', 'default_subtitle_mode'],
      ['cache_max_gb', 'cache_max_gb'],
      ['whisper_api_base_url', 'whisper_api_base_url'],
      ['whisper_model', 'whisper_model'],
      ['llm_api_base_url', 'llm_api_base_url'],
      ['llm_model', 'llm_model'],
      ['immersion_preset', 'immersion_preset'],
      ['immersion_morning_min', 'immersion_morning_min'],
      ['immersion_afternoon_min', 'immersion_afternoon_min'],
      ['immersion_bedtime_min', 'immersion_bedtime_min'],
      ['immersion_fallback_series_id', 'immersion_fallback_series_id']
    ];

    for (const [bodyKey, settingKey] of simpleMappings) {
      if (body[bodyKey] !== undefined) {
        db.setSetting(settingKey, String(body[bodyKey]));
      }
    }

    if (typeof body.baidu_secret_key === 'string' && body.baidu_secret_key.trim().length > 0) {
      db.setSetting('baidu_secret_key', body.baidu_secret_key.trim());
    }
    if (typeof body.whisper_api_key === 'string' && body.whisper_api_key.trim().length > 0) {
      db.setSetting('whisper_api_key', body.whisper_api_key.trim());
    }
    if (typeof body.llm_api_key === 'string' && body.llm_api_key.trim().length > 0) {
      db.setSetting('llm_api_key', body.llm_api_key.trim());
    }

    const boolKeys = [
      'curfew_enabled',
      'auto_quest_enabled',
      'require_family_password',
      'immersion_morning_enabled',
      'immersion_afternoon_enabled',
      'immersion_bedtime_enabled'
    ];
    for (const k of boolKeys) {
      if (body[k] !== undefined) {
        db.setSetting(k, body[k] ? '1' : '0');
      }
    }

    if (typeof body.new_family_password === 'string' && body.new_family_password.trim().length >= 4) {
      db.setSetting('family_password_hash', hashSecret(body.new_family_password.trim()));
    }

    if (typeof body.new_parent_pin === 'string') {
      const pin = body.new_parent_pin.trim();
      if (!/^\d{6}$/.test(pin)) {
        res.status(400).json({ error: '新家长 PIN 码必须为 6 位数字' });
        return;
      }
      db.setSetting('parent_pin_hash', hashSecret(pin));
    }

    res.json({ ok: true });
  });

  router.get('/baidu/auth-url', (req, res) => {
    try {
      const redirectUri = typeof req.query.redirectUri === 'string' ? req.query.redirectUri : undefined;
      const url = baidu.getAuthorizeUrl(redirectUri);
      res.json({ url });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/baidu/exchange-code', async (req, res) => {
    try {
      const { code, redirectUri } = (req.body ?? {}) as { code?: string; redirectUri?: string };
      if (!code?.trim()) {
        res.status(400).json({ error: '请粘贴百度授权页面显示的授权码 (code)' });
        return;
      }
      const result = await baidu.exchangeAuthorizationCode(code.trim(), redirectUri);
      res.json({ ok: true, expiresAt: result.expiresAt });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/baidu/browse', async (req, res) => {
    try {
      const dir = typeof req.query.dir === 'string' && req.query.dir.trim() ? req.query.dir : '/';
      const result = await baidu.listSubdirectories(dir);
      res.json(result);
    } catch (err) {
      const errno = err instanceof BaiduApiError ? err.errno : undefined;
      res.status(400).json({ error: err instanceof Error ? err.message : String(err), errno });
    }
  });

  router.post('/storage/sync', async (req, res) => {
    try {
      const mode = (req.body as { mode?: 'local' | 'baidu' })?.mode;
      const result = await syncService.syncLibrary(mode);
      quests.ensureDailyQuests(getTodayDateString(), true);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch('/series/:id', (req, res) => {
    const seriesId = Number(req.params.id);
    const { level, is_primary_quest, preferred_audio_track } = (req.body ?? {}) as {
      level?: number;
      is_primary_quest?: boolean;
      preferred_audio_track?: number | null;
    };

    if (level !== undefined) {
      db.db.prepare('UPDATE series SET level = ? WHERE id = ?').run(Math.max(1, Math.min(5, Number(level))), seriesId);
    }
    if (is_primary_quest !== undefined) {
      if (is_primary_quest) {
        db.db.prepare('UPDATE series SET is_primary_quest = 0').run();
      }
      db.db.prepare('UPDATE series SET is_primary_quest = ? WHERE id = ?').run(is_primary_quest ? 1 : 0, seriesId);
    }
    if (preferred_audio_track !== undefined) {
      db.db.prepare('UPDATE series SET preferred_audio_track = ? WHERE id = ?').run(preferred_audio_track, seriesId);
    }
    res.json({ ok: true });
  });

  router.post('/cache/enqueue', (req, res) => {
    const { episodeId, seriesId, forceRecache = false } = (req.body ?? {}) as {
      episodeId?: number;
      seriesId?: number;
      forceRecache?: boolean;
    };

    if (episodeId) {
      if (forceRecache) {
        db.db.prepare(`UPDATE episodes SET cache_status = 'none', cached_video_path = NULL WHERE id = ?`).run(episodeId);
      }
      cacheWorker.enqueue(episodeId, true);
      res.json({ ok: true, queued: 1, cache: cacheWorker.getStatus() });
      return;
    }

    if (seriesId) {
      if (forceRecache) {
        db.db.prepare(`UPDATE episodes SET cache_status = 'none', cached_video_path = NULL WHERE series_id = ?`).run(seriesId);
      }
      const count = cacheWorker.enqueueSeries(seriesId, false);
      res.json({ ok: true, queued: count, cache: cacheWorker.getStatus() });
      return;
    }

    res.status(400).json({ error: '请提供 episodeId 或 seriesId' });
  });

  router.post('/episodes/:id/ai-subtitle', async (req, res) => {
    try {
      const episodeId = Number(req.params.id);
      const result = await whisper.generateEnglishSubtitle(episodeId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/episodes/:id/ai-pack', (req, res) => {
    const pack = aiPacks.getStudyPack(Number(req.params.id));
    res.json({ pack });
  });

  router.post('/episodes/:id/ai-pack', async (req, res) => {
    try {
      const episodeId = Number(req.params.id);
      const { autoTranscribe = false, customContext = '' } = (req.body ?? {}) as {
        autoTranscribe?: boolean;
        customContext?: string;
      };
      const pack = await aiPacks.generateStudyPack(episodeId, { autoTranscribe, customContext });
      res.json({ ok: true, pack });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/episodes/:id/cache', (req, res) => {
    try {
      const result = cacheWorker.clearEpisodeCache(Number(req.params.id));
      res.json({ ok: true, ...result, cache: cacheWorker.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/episodes/:id/subtitle', (req, res) => {
    try {
      const result = cacheWorker.clearEpisodeSubtitle(Number(req.params.id));
      res.json({ ok: true, ...result, cache: cacheWorker.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/episodes/:id/ai-pack', (req, res) => {
    aiPacks.deleteStudyPack(Number(req.params.id));
    res.json({ ok: true });
  });

  return router;
}

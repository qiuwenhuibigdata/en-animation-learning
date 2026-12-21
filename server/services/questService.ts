import type { AppDatabase, DailyTaskRow, EpisodeRow } from '../db/database.js';
import { getTodayDateString } from '../db/database.js';
import type { MediaCacheWorker } from '../media/cacheWorker.js';

export interface EnrichedDailyTask extends DailyTaskRow {
  episode_title: string;
  episode_num: number;
  series_id: number;
  series_title: string;
  series_level: number;
  cache_status: string;
  duration_sec: number;
  has_subtitles: boolean;
}

export interface ScreenTimeStatus {
  today: string;
  limitSec: number;
  usedScreenSec: number;
  usedAudioSec: number;
  bonusMinutes: number;
  remainingScreenSec: number;
  isScreenLocked: boolean;
  isCurfew: boolean;
  curfewWindow: { enabled: boolean; start: string; end: string };
  isFreeLibraryUnlocked: boolean;
  totalQuests: number;
  completedQuests: number;
}

export function isTimeInCurfew(now: Date, startHHMM: string, endHHMM: string): boolean {
  const parseMinutes = (hhmm: string): number | null => {
    const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const start = parseMinutes(startHHMM);
  const end = parseMinutes(endHHMM);
  if (start === null || end === null || start === end) return false;

  const current = now.getHours() * 60 + now.getMinutes();
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight wrap, e.g. 21:30 -> 07:00
  return current >= start || current < end;
}

export class QuestService {
  private readonly db: AppDatabase;
  private readonly cacheWorker: MediaCacheWorker;

  constructor(db: AppDatabase, cacheWorker: MediaCacheWorker) {
    this.db = db;
    this.cacheWorker = cacheWorker;
  }

  public ensureDailyQuests(dateStr = getTodayDateString(), enqueueCache = true): EnrichedDailyTask[] {
    const storageMode = this.db.getSetting('storage_mode', 'local');
    const existing = this.getDailyTasks(dateStr);

    if (existing.length === 0 && this.db.getSetting('auto_quest_enabled', '1') === '1') {
      // Quest 1: Watch next unwatched episode (prefer primary quest series, then lowest level)
      const watchCandidate = this.db.db.prepare(`
        SELECT e.id, e.series_id, e.episode_num
        FROM episodes e
        JOIN series s ON s.id = e.series_id
        WHERE e.storage_mode = ?
        ORDER BY
          CASE WHEN e.watch_count = 0 THEN 0 ELSE 1 END ASC,
          s.is_primary_quest DESC,
          s.level ASC,
          s.id ASC,
          e.episode_num ASC
        LIMIT 1
      `).get(storageMode) as { id: number; series_id: number; episode_num: number } | undefined;

      if (watchCandidate) {
        this.db.db.prepare(`
          INSERT OR IGNORE INTO daily_tasks (task_date, task_type, episode_id, sort_order)
          VALUES (?, 'watch_new', ?, 1)
        `).run(dateStr, watchCandidate.id);
      }

      // Quest 2: Blind listening review from previously watched audio pool
      const reviewCandidate = this.db.db.prepare(`
        SELECT e.id
        FROM episodes e
        WHERE e.storage_mode = ?
          AND e.in_audio_pool = 1
          AND (? IS NULL OR e.id != ?)
        ORDER BY e.listen_count ASC, COALESCE(e.last_accessed_at, '') ASC
        LIMIT 1
      `).get(storageMode, watchCandidate?.id ?? null, watchCandidate?.id ?? null) as { id: number } | undefined;

      if (reviewCandidate) {
        this.db.db.prepare(`
          INSERT OR IGNORE INTO daily_tasks (task_date, task_type, episode_id, sort_order)
          VALUES (?, 'blind_listen', ?, 2)
        `).run(dateStr, reviewCandidate.id);
      }
    }

    const tasks = this.getDailyTasks(dateStr);

    if (enqueueCache && tasks.length > 0) {
      for (const t of tasks) {
        this.cacheWorker.enqueue(t.episode_id, true);
        // Pre-cache next 1 upcoming episode in the same series for seamless playback
        const nextEp = this.db.db.prepare(`
          SELECT id FROM episodes
          WHERE series_id = ? AND episode_num > ?
          ORDER BY episode_num ASC
          LIMIT 1
        `).get(t.series_id, t.episode_num) as { id: number } | undefined;
        if (nextEp) {
          this.cacheWorker.enqueue(nextEp.id, false);
        }
      }
    }

    return tasks;
  }

  public getDailyTasks(dateStr = getTodayDateString()): EnrichedDailyTask[] {
    const rows = this.db.db.prepare(`
      SELECT
        dt.*,
        e.title AS episode_title,
        e.episode_num,
        e.series_id,
        e.cache_status,
        e.duration_sec,
        e.cached_vtt_path,
        e.subtitle_source_path,
        s.title AS series_title,
        s.level AS series_level
      FROM daily_tasks dt
      JOIN episodes e ON e.id = dt.episode_id
      JOIN series s ON s.id = e.series_id
      WHERE dt.task_date = ?
      ORDER BY dt.sort_order ASC, dt.id ASC
    `).all(dateStr) as unknown as Array<EnrichedDailyTask & { cached_vtt_path: string | null; subtitle_source_path: string | null }>;

    return rows.map((r) => ({
      ...r,
      has_subtitles: Boolean(r.cached_vtt_path || r.subtitle_source_path)
    }));
  }

  public getScreenTimeStatus(now = new Date()): ScreenTimeStatus {
    const today = getTodayDateString(now);
    const log = this.db.getOrCreateStudyLog(today);
    const baseLimitMin = Math.max(1, Number(this.db.getSetting('daily_screen_limit_min', '30')) || 30);
    const bonusMinutes = log.bonus_screen_minutes || 0;
    const limitSec = (baseLimitMin + bonusMinutes) * 60;
    const usedScreenSec = log.screen_seconds || 0;
    const usedAudioSec = log.audio_seconds || 0;
    const remainingScreenSec = Math.max(0, limitSec - usedScreenSec);

    const curfewEnabled = this.db.getSetting('curfew_enabled', '0') === '1';
    const curfewStart = this.db.getSetting('curfew_start', '21:30');
    const curfewEnd = this.db.getSetting('curfew_end', '07:00');
    const isCurfew = curfewEnabled && isTimeInCurfew(now, curfewStart, curfewEnd);

    const tasks = this.getDailyTasks(today);
    const completedQuests = tasks.filter((t) => t.completed === 1).length;
    const isFreeLibraryUnlocked = tasks.length === 0 || completedQuests >= tasks.length;

    return {
      today,
      limitSec,
      usedScreenSec,
      usedAudioSec,
      bonusMinutes,
      remainingScreenSec,
      isScreenLocked: remainingScreenSec <= 0 || isCurfew,
      isCurfew,
      curfewWindow: { enabled: curfewEnabled, start: curfewStart, end: curfewEnd },
      isFreeLibraryUnlocked,
      totalQuests: tasks.length,
      completedQuests
    };
  }

  public checkPlaybackPermission(
    episode: EpisodeRow,
    requestedMode: 'video' | 'audio',
    now = new Date()
  ): { allowed: boolean; reason?: string; code?: string } {
    const status = this.getScreenTimeStatus(now);

    if (status.isCurfew) {
      return {
        allowed: false,
        code: 'CURFEW_ACTIVE',
        reason: `夜间护眼休息时段 (${status.curfewWindow.start} - ${status.curfewWindow.end})，明天再来探索吧！`
      };
    }

    const todayTasks = this.getDailyTasks(status.today);
    const isTodayQuestEpisode = todayTasks.some((t) => t.episode_id === episode.id);

    if (requestedMode === 'audio') {
      const fallbackSeriesId = Number(this.db.getSetting('immersion_fallback_series_id', '0')) || 0;
      const isFallbackSong = fallbackSeriesId > 0 && episode.series_id === fallbackSeriesId;
      // Audio-only mode is ALWAYS allowed for today's quests, audio pool episodes, fallback songs, or when library is unlocked!
      if (isTodayQuestEpisode || episode.in_audio_pool === 1 || isFallbackSong || status.isFreeLibraryUnlocked) {
        return { allowed: true };
      }
      return {
        allowed: false,
        code: 'QUESTS_REQUIRED',
        reason: '请先完成今日闯关任务，再解锁自由片库！'
      };
    }

    // Video mode checks
    if (status.remainingScreenSec <= 0) {
      return {
        allowed: false,
        code: 'SCREEN_TIME_EXHAUSTED',
        reason: '今日屏幕护眼时长已用完，已为你保留纯音频磨耳朵模式！'
      };
    }

    if (!isTodayQuestEpisode && !status.isFreeLibraryUnlocked) {
      return {
        allowed: false,
        code: 'QUESTS_REQUIRED',
        reason: '请先完成上方「今日闯关任务」，通关后立刻解锁自由选片片库！'
      };
    }

    return { allowed: true };
  }

  public getInputStats(): {
    totalWatchSec: number;
    totalAudioSec: number;
    totalInputSec: number;
    totalWatchHours: number;
    totalAudioHours: number;
    totalInputHours: number;
    streakDays: number;
  } {
    const totals = this.db.db.prepare(`
      SELECT
        COALESCE(SUM(screen_seconds), 0) AS watch_sec,
        COALESCE(SUM(audio_seconds), 0) AS audio_sec
      FROM study_logs
    `).get() as { watch_sec: number; audio_sec: number };

    const activeDates = this.db.db.prepare(`
      SELECT log_date FROM study_logs
      WHERE (screen_seconds + audio_seconds) >= 5
      ORDER BY log_date DESC
    `).all() as Array<{ log_date: string }>;

    let streakDays = 0;
    const today = new Date();
    const dateSet = new Set(activeDates.map((r) => r.log_date));
    const cursor = new Date(today);
    if (!dateSet.has(getTodayDateString(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (dateSet.has(getTodayDateString(cursor))) {
      streakDays++;
      cursor.setDate(cursor.getDate() - 1);
    }

    const totalWatchSec = totals.watch_sec || 0;
    const totalAudioSec = totals.audio_sec || 0;
    const totalInputSec = totalWatchSec + totalAudioSec;

    return {
      totalWatchSec,
      totalAudioSec,
      totalInputSec,
      totalWatchHours: Number((totalWatchSec / 3600).toFixed(2)),
      totalAudioHours: Number((totalAudioSec / 3600).toFixed(2)),
      totalInputHours: Number((totalInputSec / 3600).toFixed(2)),
      streakDays
    };
  }
}

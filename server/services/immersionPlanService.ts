import { getTodayDateString, type AppDatabase, type EpisodeRow } from '../db/database.js';
import type { MediaCacheWorker } from '../media/cacheWorker.js';
import type { QuestService } from './questService.js';

export type ImmersionSlotId = 'morning' | 'afternoon' | 'bedtime';

export interface ImmersionSlotItem {
  episodeId: number;
  episodeNum: number;
  title: string;
  seriesId: number;
  seriesTitle: string;
  seriesLevel: number;
  durationSec: number;
  cacheStatus: string;
  hasSubtitles: boolean;
  hasAiPack: boolean;
  reviewTag: string;
  completed: boolean;
  isFallbackSong?: boolean;
}

export interface ImmersionSlot {
  id: ImmersionSlotId;
  title: string;
  subtitle: string;
  mode: 'audio' | 'video';
  targetMin: number;
  completedSec: number;
  isCompleted: boolean;
  isQuestGate: boolean;
  items: ImmersionSlotItem[];
  emptyHint?: string;
}

export interface DailyImmersionPlan {
  today: string;
  preset: 'standard' | 'intensive';
  totalTargetMin: number;
  totalCompletedMin: number;
  overallProgressPct: number;
  todayStars: number;
  slots: ImmersionSlot[];
}

interface FamiliarEpisodeRow extends EpisodeRow {
  series_title: string;
  series_level: number;
  has_ai_pack: number;
}

export function computeCalendarDaysDiff(pastIsoOrDate: string, now = new Date()): number {
  const normalized = pastIsoOrDate.includes('T') || pastIsoOrDate.includes(' ')
    ? new Date(pastIsoOrDate.replace(' ', 'T') + (pastIsoOrDate.endsWith('Z') || pastIsoOrDate.includes('+') ? '' : 'Z'))
    : new Date(`${pastIsoOrDate}T00:00:00`);
  if (Number.isNaN(normalized.getTime())) return 0;

  const pastLocal = new Date(normalized.getFullYear(), normalized.getMonth(), normalized.getDate());
  const nowLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((nowLocal.getTime() - pastLocal.getTime()) / (24 * 60 * 60 * 1000));
  return Math.max(0, diffDays);
}

export class ImmersionPlanService {
  private readonly db: AppDatabase;
  private readonly quests: QuestService;
  private readonly cacheWorker: MediaCacheWorker;

  constructor(db: AppDatabase, quests: QuestService, cacheWorker: MediaCacheWorker) {
    this.db = db;
    this.quests = quests;
    this.cacheWorker = cacheWorker;
  }

  public buildDailyPlan(now = new Date(), enqueueAudioCache = true): DailyImmersionPlan {
    const today = getTodayDateString(now);
    const storageMode = this.db.getSetting('storage_mode', 'local');
    const preset = (this.db.getSetting('immersion_preset', 'standard') === 'intensive'
      ? 'intensive'
      : 'standard') as 'standard' | 'intensive';

    const morningEnabled = this.db.getSetting('immersion_morning_enabled', '1') === '1';
    const afternoonEnabled = this.db.getSetting('immersion_afternoon_enabled', '1') === '1';
    const bedtimeEnabled = this.db.getSetting('immersion_bedtime_enabled', '1') === '1';

    const morningMin = Math.max(5, Number(this.db.getSetting('immersion_morning_min', '10')) || 10);
    const afternoonMin = Math.max(5, Number(this.db.getSetting('immersion_afternoon_min', '15')) || 15);
    const bedtimeMin = Math.max(5, Number(this.db.getSetting('immersion_bedtime_min', '15')) || 15);
    const fallbackSeriesId = Number(this.db.getSetting('immersion_fallback_series_id', '0')) || 0;

    const todayQuests = this.quests.ensureDailyQuests(today, enqueueAudioCache);
    const studyLog = this.db.getOrCreateStudyLog(today);

    const slotLogs = this.db.db.prepare(`
      SELECT slot_id, completed_seconds FROM immersion_slot_logs WHERE log_date = ?
    `).all(today) as unknown as Array<{ slot_id: string; completed_seconds: number }>;
    const slotSecMap = new Map(slotLogs.map((r) => [r.slot_id, r.completed_seconds]));

    // Familiar pool episodes eligible for spaced-repetition audio review
    const familiarRows = this.db.db.prepare(`
      SELECT e.*, s.title AS series_title, s.level AS series_level,
        EXISTS(SELECT 1 FROM episode_ai_packs p WHERE p.episode_id = e.id) AS has_ai_pack
      FROM episodes e
      JOIN series s ON s.id = e.series_id
      WHERE e.storage_mode = ?
        AND (e.watch_count > 0 OR e.in_audio_pool = 1)
      ORDER BY e.listen_count ASC, e.id ASC
    `).all(storageMode) as unknown as FamiliarEpisodeRow[];

    const morningDays = preset === 'intensive' ? [1, 2, 4] : [1, 3];
    const bedtimeDays = preset === 'intensive' ? [0, 7] : [0, 7, 14];

    const annotated = familiarRows.map((row) => {
      const refTime = row.first_watched_at || row.updated_at;
      const daysSince = computeCalendarDaysDiff(refTime, now);
      return { row, daysSince };
    });

    // Select Morning candidates: D+1, D+3 (or D+2, D+4) first, then least-listened familiar episodes
    const morningSelected: Array<{ row: FamiliarEpisodeRow; tag: string }> = [];
    const usedIds = new Set<number>();

    for (const d of morningDays) {
      for (const item of annotated) {
        if (morningSelected.length >= 4) break;
        if (item.daysSince === d && !usedIds.has(item.row.id)) {
          usedIds.add(item.row.id);
          morningSelected.push({
            row: item.row,
            tag: d === 1 ? 'Memory Boost · D+1' : `Retention · D+${d}`
          });
        }
      }
    }

    // Select Bedtime candidates: D+0 (watched today!) first, then D+7 / D+14
    const bedtimeSelected: Array<{ row: FamiliarEpisodeRow; tag: string }> = [];
    for (const d of bedtimeDays) {
      for (const item of annotated) {
        if (bedtimeSelected.length >= 4) break;
        if (item.daysSince === d && !usedIds.has(item.row.id)) {
          usedIds.add(item.row.id);
          bedtimeSelected.push({
            row: item.row,
            tag: d === 0 ? 'Fresh Review · D+0' : `Long-Term · D+${d}`
          });
        }
      }
    }

    // Fill remaining slots from familiar pool up to target count
    for (const item of annotated) {
      if (morningSelected.length >= 3) break;
      if (!usedIds.has(item.row.id)) {
        usedIds.add(item.row.id);
        morningSelected.push({ row: item.row, tag: 'Ear Review' });
      }
    }
    for (const item of annotated) {
      if (bedtimeSelected.length >= 3) break;
      if (!usedIds.has(item.row.id)) {
        usedIds.add(item.row.id);
        bedtimeSelected.push({ row: item.row, tag: 'Ear Review' });
      }
    }
    // If total familiar pool is small (e.g., 1-2 episodes total), allow bedtime to reuse D+0 or remaining familiar items
    if (bedtimeSelected.length === 0 && familiarRows.length > 0) {
      for (const item of annotated.slice(0, 3)) {
        bedtimeSelected.push({
          row: item.row,
          tag: item.daysSince === 0 ? 'Fresh Review · D+0' : 'Ear Review'
        });
      }
    }
    if (morningSelected.length === 0 && familiarRows.length > 0) {
      for (const item of annotated.slice(0, 3)) {
        morningSelected.push({
          row: item.row,
          tag: item.daysSince === 1 ? 'Memory Boost · D+1' : 'Ear Review'
        });
      }
    }

    // Cold-start fallback series when no watched episodes exist yet
    let fallbackItems: ImmersionSlotItem[] = [];
    if (familiarRows.length === 0 && fallbackSeriesId > 0) {
      const fallbackRows = this.db.db.prepare(`
        SELECT e.*, s.title AS series_title, s.level AS series_level,
          EXISTS(SELECT 1 FROM episode_ai_packs p WHERE p.episode_id = e.id) AS has_ai_pack
        FROM episodes e
        JOIN series s ON s.id = e.series_id
        WHERE e.series_id = ?
        ORDER BY e.episode_num ASC
        LIMIT 3
      `).all(fallbackSeriesId) as unknown as FamiliarEpisodeRow[];

      fallbackItems = fallbackRows.map((r) => ({
        episodeId: r.id,
        episodeNum: r.episode_num,
        title: r.title,
        seriesId: r.series_id,
        seriesTitle: r.series_title,
        seriesLevel: r.series_level,
        durationSec: r.duration_sec,
        cacheStatus: r.cache_status,
        hasSubtitles: Boolean(r.cached_vtt_path || r.subtitle_source_path),
        hasAiPack: r.has_ai_pack === 1,
        reviewTag: 'Starter Songs',
        completed: false,
        isFallbackSong: true
      }));
    }

    const toAudioSlotItem = (row: FamiliarEpisodeRow, tag: string): ImmersionSlotItem => ({
      episodeId: row.id,
      episodeNum: row.episode_num,
      title: row.title,
      seriesId: row.series_id,
      seriesTitle: row.series_title,
      seriesLevel: row.series_level,
      durationSec: row.duration_sec,
      cacheStatus: row.cache_status,
      hasSubtitles: Boolean(row.cached_vtt_path || row.subtitle_source_path),
      hasAiPack: row.has_ai_pack === 1,
      reviewTag: tag,
      completed: false
    });

    const slots: ImmersionSlot[] = [];

    if (morningEnabled) {
      const items = morningSelected.length > 0
        ? morningSelected.map((x) => toAudioSlotItem(x.row, x.tag))
        : fallbackItems;
      const completedSec = slotSecMap.get('morning') ?? 0;
      slots.push({
        id: 'morning',
        title: 'Morning Wake-up',
        subtitle: preset === 'intensive' ? 'Audio Review · D+1 / D+2 / D+4' : 'Audio Review · D+1 & D+3 Boost',
        mode: 'audio',
        targetMin: morningMin,
        completedSec,
        isCompleted: completedSec >= morningMin * 60,
        isQuestGate: false,
        items,
        emptyHint: items.length === 0
          ? 'Watch cartoons in Afternoon Cinema first — familiar stories will appear here tomorrow!'
          : undefined
      });
    }

    if (afternoonEnabled) {
      const aiPackRows = this.db.db.prepare('SELECT episode_id FROM episode_ai_packs').all() as Array<{ episode_id: number }>;
      const aiSet = new Set(aiPackRows.map((r) => r.episode_id));
      const items: ImmersionSlotItem[] = todayQuests.map((q) => ({
        episodeId: q.episode_id,
        episodeNum: q.episode_num,
        title: q.episode_title,
        seriesId: q.series_id,
        seriesTitle: q.series_title,
        seriesLevel: q.series_level,
        durationSec: q.duration_sec,
        cacheStatus: q.cache_status,
        hasSubtitles: q.has_subtitles,
        hasAiPack: aiSet.has(q.episode_id),
        reviewTag: q.task_type === 'blind_listen' ? 'Quest · Blind Ear' : 'Quest · New Episode',
        completed: q.completed === 1
      }));
      const completedSec = Math.max(slotSecMap.get('afternoon') ?? 0, studyLog.screen_seconds || 0);
      const allQuestsDone = items.length === 0 || items.every((i) => i.completed);
      slots.push({
        id: 'afternoon',
        title: 'Afternoon Cinema',
        subtitle: 'Comprehensible Video + AI Warmup & Quiz',
        mode: 'video',
        targetMin: afternoonMin,
        completedSec,
        isCompleted: allQuestsDone && completedSec > 0,
        isQuestGate: true,
        items,
        emptyHint: items.length === 0 ? 'Sync your library in Parent Console to start today\'s quest.' : undefined
      });
    }

    if (bedtimeEnabled) {
      const items = bedtimeSelected.length > 0
        ? bedtimeSelected.map((x) => toAudioSlotItem(x.row, x.tag))
        : fallbackItems;
      const completedSec = slotSecMap.get('bedtime') ?? 0;
      slots.push({
        id: 'bedtime',
        title: 'Bedtime Immersion',
        subtitle: 'D+0 Same-Day Consolidation + D+7 Review',
        mode: 'audio',
        targetMin: bedtimeMin,
        completedSec,
        isCompleted: completedSec >= bedtimeMin * 60,
        isQuestGate: false,
        items,
        emptyHint: items.length === 0
          ? 'Finish today\'s cartoon in Afternoon Cinema — it unlocks tonight\'s D+0 fresh audio review!'
          : undefined
      });
    }

    if (enqueueAudioCache) {
      for (const slot of slots) {
        if (slot.mode === 'audio') {
          for (const item of slot.items) {
            this.cacheWorker.enqueue(item.episodeId, false);
          }
        }
      }
    }

    const totalTargetMin = slots.reduce((acc, s) => acc + s.targetMin, 0);
    const clampedCompletedSec = slots.reduce((acc, s) => acc + Math.min(s.targetMin * 60, s.completedSec), 0);
    const totalCompletedMin = Number((clampedCompletedSec / 60).toFixed(1));
    const overallProgressPct = totalTargetMin > 0
      ? Math.min(100, Math.round((clampedCompletedSec / (totalTargetMin * 60)) * 100))
      : 0;

    return {
      today,
      preset,
      totalTargetMin,
      totalCompletedMin,
      overallProgressPct,
      todayStars: studyLog.bonus_stars || 0,
      slots
    };
  }
}

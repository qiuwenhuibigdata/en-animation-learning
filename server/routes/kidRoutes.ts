import fs from 'node:fs';
import { Router } from 'express';
import { getTodayDateString, type AppDatabase, type EpisodeRow, type SeriesRow } from '../db/database.js';
import type { AiStudyPackService } from '../media/aiStudyPackService.js';
import type { MediaCacheWorker } from '../media/cacheWorker.js';
import { MAX_TTS_TEXT_LENGTH, type EdgeTtsService } from '../media/edgeTtsService.js';
import { convertSubtitleTextToVtt, parseVttCues } from '../media/subtitleUtils.js';
import { resolveLocalFilePath } from '../providers/localFolderProvider.js';
import type { ImmersionPlanService } from '../services/immersionPlanService.js';
import type { QuestService } from '../services/questService.js';

export function createKidRoutes(
  db: AppDatabase,
  quests: QuestService,
  cacheWorker: MediaCacheWorker,
  aiPacks: AiStudyPackService,
  immersionPlan: ImmersionPlanService,
  edgeTts: EdgeTtsService
): Router {
  const router = Router();

  router.get('/home', (_req, res) => {
    const today = getTodayDateString();
    const dailyQuests = quests.ensureDailyQuests(today, true);
    const screenTime = quests.getScreenTimeStatus();
    const stats = quests.getInputStats();
    const storageMode = db.getSetting('storage_mode', 'local');

    const seriesRows = db.db.prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM episodes e WHERE e.series_id = s.id AND e.watch_count > 0) AS watched_count,
        (SELECT id FROM episodes e WHERE e.series_id = s.id ORDER BY e.episode_num ASC LIMIT 1) AS first_episode_id
      FROM series s
      WHERE s.storage_mode = ?
      ORDER BY s.level ASC, s.is_primary_quest DESC, s.title ASC
    `).all(storageMode) as unknown as Array<SeriesRow & { watched_count: number; first_episode_id: number | null }>;

    const audioPoolCount = (db.db.prepare(`
      SELECT COUNT(*) AS cnt FROM episodes WHERE storage_mode = ? AND in_audio_pool = 1
    `).get(storageMode) as { cnt: number }).cnt;

    const aiPackRows = db.db.prepare('SELECT episode_id FROM episode_ai_packs').all() as Array<{ episode_id: number }>;
    const aiPackEpisodeIds = aiPackRows.map((r) => r.episode_id);
    const aiSet = new Set(aiPackEpisodeIds);
    const totalStars = (db.db.prepare('SELECT COALESCE(SUM(bonus_stars), 0) AS stars FROM study_logs').get() as { stars: number }).stars;
    const plan = immersionPlan.buildDailyPlan(new Date(), true);

    res.json({
      today,
      quests: dailyQuests.map((q) => ({ ...q, hasAiPack: aiSet.has(q.episode_id) })),
      screenTime,
      stats,
      totalStars,
      aiPackEpisodeIds,
      immersionPlan: plan,
      defaultSubtitleMode: db.getSetting('default_subtitle_mode', 'hidden'),
      audioPoolCount,
      series: seriesRows
    });
  });

  router.get('/series/:id', (req, res) => {
    const seriesId = Number(req.params.id);
    const series = db.db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as unknown as SeriesRow | undefined;
    if (!series) {
      res.status(404).json({ error: '动画系列不存在' });
      return;
    }
    const episodes = db.db.prepare(`
      SELECT * FROM episodes WHERE series_id = ? ORDER BY episode_num ASC, id ASC
    `).all(seriesId) as unknown as EpisodeRow[];

    const screenTime = quests.getScreenTimeStatus();
    const todayTasks = quests.getDailyTasks(screenTime.today);
    const questEpisodeIds = new Set(todayTasks.map((t) => t.episode_id));
    const aiPackRows = db.db.prepare('SELECT episode_id FROM episode_ai_packs').all() as Array<{ episode_id: number }>;
    const aiSet = new Set(aiPackRows.map((r) => r.episode_id));

    res.json({
      series,
      screenTime,
      episodes: episodes.map((ep) => ({
        ...ep,
        isTodayQuest: questEpisodeIds.has(ep.id),
        hasSubtitles: Boolean(ep.cached_vtt_path || ep.subtitle_source_path),
        hasAiPack: aiSet.has(ep.id)
      }))
    });
  });

  router.get('/episodes/:id', (req, res) => {
    const episodeId = Number(req.params.id);
    const ep = db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) {
      res.status(404).json({ error: '剧集不存在' });
      return;
    }
    const series = db.db.prepare('SELECT * FROM series WHERE id = ?').get(ep.series_id) as unknown as SeriesRow;
    const videoPerm = quests.checkPlaybackPermission(ep, 'video');
    const audioPerm = quests.checkPlaybackPermission(ep, 'audio');
    const screenTime = quests.getScreenTimeStatus();
    const todayTasks = quests.getDailyTasks(screenTime.today).filter((t) => t.episode_id === ep.id);

    // Load subtitle cues if cached or available locally
    let cues: ReturnType<typeof parseVttCues> = [];
    if (ep.cached_vtt_path && fs.existsSync(ep.cached_vtt_path)) {
      cues = parseVttCues(fs.readFileSync(ep.cached_vtt_path, 'utf8'));
    } else if (ep.storage_mode === 'local' && ep.subtitle_source_path) {
      try {
        const localRoot = db.getSetting('local_media_root');
        const subPath = resolveLocalFilePath(localRoot, ep.subtitle_source_path);
        if (fs.existsSync(subPath)) {
          const ext = subPath.slice(subPath.lastIndexOf('.'));
          cues = parseVttCues(convertSubtitleTextToVtt(fs.readFileSync(subPath, 'utf8'), ext));
        }
      } catch {
        cues = [];
      }
    }

    const nextEp = db.db.prepare(`
      SELECT id, title, episode_num FROM episodes
      WHERE series_id = ? AND episode_num > ?
      ORDER BY episode_num ASC LIMIT 1
    `).get(ep.series_id, ep.episode_num) as { id: number; title: string; episode_num: number } | undefined;

    const savedSentences = db.db.prepare(`
      SELECT * FROM saved_sentences WHERE episode_id = ? ORDER BY start_sec ASC
    `).all(episodeId);

    const aiStudyPack = aiPacks.getStudyPack(episodeId);
    const bestQuizAttempt = db.db.prepare(`
      SELECT score, total_questions, stars_earned, created_at
      FROM ai_quiz_attempts
      WHERE episode_id = ?
      ORDER BY score DESC, id DESC
      LIMIT 1
    `).get(episodeId) as { score: number; total_questions: number; stars_earned: number; created_at: string } | undefined;

    // Trigger pre-cache if not ready
    if (ep.cache_status === 'none' || ep.cache_status === 'failed') {
      cacheWorker.enqueue(ep.id, true);
    }

    res.json({
      episode: ep,
      series,
      permissions: {
        video: videoPerm,
        audio: audioPerm
      },
      todayTasks,
      screenTime,
      defaultSubtitleMode: db.getSetting('default_subtitle_mode', 'hidden'),
      cues,
      savedSentences,
      aiStudyPack,
      bestQuizAttempt: bestQuizAttempt ?? null,
      nextEpisode: nextEp ?? null
    });
  });

  router.post('/progress', (req, res) => {
    const {
      episodeId,
      mode = 'video',
      slotId,
      deltaSec = 0,
      positionSec = 0,
      durationSec = 0,
      completed = false
    } = (req.body ?? {}) as {
      episodeId?: number;
      mode?: 'video' | 'audio';
      slotId?: 'morning' | 'afternoon' | 'bedtime';
      deltaSec?: number;
      positionSec?: number;
      durationSec?: number;
      completed?: boolean;
    };

    if (!episodeId) {
      res.status(400).json({ error: '缺少 episodeId' });
      return;
    }

    const ep = db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) {
      res.status(404).json({ error: '剧集不存在' });
      return;
    }

    const today = getTodayDateString();
    db.getOrCreateStudyLog(today);

    const maxDelta = mode === 'audio' ? 600 : 120;
    const safeDelta = Math.max(0, Math.min(maxDelta, Math.round(Number(deltaSec) || 0)));
    let slotBonusStarsEarned = 0;

    if (safeDelta > 0) {
      if (mode === 'video') {
        db.db.prepare('UPDATE study_logs SET screen_seconds = screen_seconds + ? WHERE log_date = ?').run(safeDelta, today);
      } else {
        db.db.prepare('UPDATE study_logs SET audio_seconds = audio_seconds + ? WHERE log_date = ?').run(safeDelta, today);
      }

      if (slotId && ['morning', 'afternoon', 'bedtime'].includes(slotId)) {
        const prevSlot = db.db.prepare(`
          SELECT completed_seconds FROM immersion_slot_logs WHERE log_date = ? AND slot_id = ?
        `).get(today, slotId) as { completed_seconds: number } | undefined;
        const prevSec = prevSlot?.completed_seconds ?? 0;
        const nextSec = prevSec + safeDelta;

        db.db.prepare(`
          INSERT INTO immersion_slot_logs (log_date, slot_id, completed_seconds)
          VALUES (?, ?, ?)
          ON CONFLICT(log_date, slot_id) DO UPDATE SET completed_seconds = completed_seconds + excluded.completed_seconds
        `).run(today, slotId, safeDelta);

        if (slotId === 'morning' || slotId === 'bedtime') {
          const targetMin = Math.max(5, Number(db.getSetting(`immersion_${slotId}_min`, '10')) || 10);
          const targetSec = targetMin * 60;
          if (prevSec < targetSec && nextSec >= targetSec) {
            slotBonusStarsEarned = 2;
            db.db.prepare('UPDATE study_logs SET bonus_stars = bonus_stars + 2 WHERE log_date = ?').run(today);
          }
        }
      }
    }

    const effectiveDuration = Number(durationSec) > 0 ? Number(durationSec) : ep.duration_sec;
    const isCompletedNow = Boolean(completed) || (effectiveDuration > 0 && positionSec >= effectiveDuration * 0.85);

    db.db.prepare(`
      UPDATE episodes
      SET last_position_sec = ?,
          duration_sec = CASE WHEN ? > 0 AND duration_sec = 0 THEN ? ELSE duration_sec END,
          last_accessed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(isCompletedNow ? 0 : Math.max(0, positionSec), effectiveDuration, effectiveDuration, episodeId);

    const prevStatus = quests.getScreenTimeStatus();
    let questCompletedNow = false;

    if (isCompletedNow) {
      if (mode === 'video') {
        db.db.prepare(`
          UPDATE episodes
          SET watch_count = watch_count + 1,
              in_audio_pool = 1,
              first_watched_at = COALESCE(first_watched_at, CURRENT_TIMESTAMP),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(episodeId);
      } else {
        db.db.prepare(`
          UPDATE episodes
          SET listen_count = listen_count + 1,
              in_audio_pool = 1,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(episodeId);
      }

      // Mark matching today's daily quests completed
      const matchingTasks = db.db.prepare(`
        SELECT id, task_type FROM daily_tasks
        WHERE task_date = ? AND episode_id = ? AND completed = 0
      `).all(today, episodeId) as Array<{ id: number; task_type: string }>;

      for (const task of matchingTasks) {
        // Both video and audio can complete blind_listen or watch_new if finished (audio-only transition also finishes watch_new!)
        db.db.prepare(`
          UPDATE daily_tasks SET completed = 1, completed_at = CURRENT_TIMESTAMP WHERE id = ?
        `).run(task.id);
        db.db.prepare(`
          UPDATE study_logs SET quests_completed = quests_completed + 1 WHERE log_date = ?
        `).run(today);
        questCompletedNow = true;
      }

      // Auto pre-cache next episode in the same series
      const nextEp = db.db.prepare(`
        SELECT id FROM episodes WHERE series_id = ? AND episode_num > ? ORDER BY episode_num ASC LIMIT 1
      `).get(ep.series_id, ep.episode_num) as { id: number } | undefined;
      if (nextEp) {
        cacheWorker.enqueue(nextEp.id, false);
      }
    }

    const updatedStatus = quests.getScreenTimeStatus();
    const libraryJustUnlocked = !prevStatus.isFreeLibraryUnlocked && updatedStatus.isFreeLibraryUnlocked;

    res.json({
      ok: true,
      completed: isCompletedNow,
      questCompletedNow,
      libraryJustUnlocked,
      slotBonusStarsEarned,
      shouldSwitchToAudioOnly: mode === 'video' && updatedStatus.remainingScreenSec <= 0,
      screenTime: updatedStatus
    });
  });

  router.post('/episodes/:id/quiz-submit', (req, res) => {
    const episodeId = Number(req.params.id);
    const pack = aiPacks.getStudyPack(episodeId);
    if (!pack || pack.quizQuestions.length === 0) {
      res.status(404).json({ error: '该集尚未生成 AI 互动问答' });
      return;
    }

    const { answers } = (req.body ?? {}) as { answers?: number[] };
    if (!Array.isArray(answers)) {
      res.status(400).json({ error: '缺少答题数组 answers' });
      return;
    }

    let score = 0;
    const results = pack.quizQuestions.map((q, idx) => {
      const selectedIndex = Number(answers[idx]);
      const correct = selectedIndex === q.correctIndex;
      if (correct) score++;
      return {
        questionId: q.id,
        correct,
        selectedIndex,
        correctIndex: q.correctIndex,
        feedbackEn: q.feedbackEn,
        feedbackZh: q.feedbackZh,
        clipStartSec: q.clipStartSec
      };
    });

    const totalQuestions = pack.quizQuestions.length;
    const potentialStars = score + (score === totalQuestions && totalQuestions > 0 ? 2 : 0);
    const prevRow = db.db.prepare(`
      SELECT COALESCE(MAX(stars_earned), 0) AS prev FROM ai_quiz_attempts WHERE episode_id = ?
    `).get(episodeId) as { prev: number };
    const newStarsEarned = Math.max(0, potentialStars - (prevRow?.prev ?? 0));

    db.db.prepare(`
      INSERT INTO ai_quiz_attempts (episode_id, score, total_questions, stars_earned)
      VALUES (?, ?, ?, ?)
    `).run(episodeId, score, totalQuestions, potentialStars);

    if (newStarsEarned > 0) {
      const today = getTodayDateString();
      db.getOrCreateStudyLog(today);
      db.db.prepare('UPDATE study_logs SET bonus_stars = bonus_stars + ? WHERE log_date = ?').run(newStarsEarned, today);
    }

    res.json({
      score,
      totalQuestions,
      newStarsEarned,
      totalStarsForEpisode: Math.max(prevRow?.prev ?? 0, potentialStars),
      results
    });
  });

  router.get('/radio', (_req, res) => {
    const storageMode = db.getSetting('storage_mode', 'local');
    const episodes = db.db.prepare(`
      SELECT e.*, s.title AS series_title, s.level AS series_level
      FROM episodes e
      JOIN series s ON s.id = e.series_id
      WHERE e.storage_mode = ?
        AND (e.in_audio_pool = 1 OR e.watch_count > 0)
      ORDER BY s.level ASC, s.title ASC, e.episode_num ASC
    `).all(storageMode);

    res.json({
      screenTime: quests.getScreenTimeStatus(),
      episodes
    });
  });

  router.get('/achievements', (_req, res) => {
    const stats = quests.getInputStats();
    const storageMode = db.getSetting('storage_mode', 'local');

    const recentLogs = db.db.prepare(`
      SELECT * FROM study_logs ORDER BY log_date DESC LIMIT 14
    `).all();

    const completedSeries = db.db.prepare(`
      SELECT s.id, s.title, s.level, s.episode_count,
        COUNT(CASE WHEN e.watch_count > 0 THEN 1 END) AS watched_episodes
      FROM series s
      LEFT JOIN episodes e ON e.series_id = s.id
      WHERE s.storage_mode = ?
      GROUP BY s.id
      HAVING s.episode_count > 0 AND watched_episodes >= s.episode_count
    `).all(storageMode);

    const savedSentences = db.db.prepare(`
      SELECT ss.*, e.title AS episode_title, e.episode_num, s.title AS series_title, s.level AS series_level
      FROM saved_sentences ss
      JOIN episodes e ON e.id = ss.episode_id
      JOIN series s ON s.id = e.series_id
      ORDER BY ss.created_at DESC
    `).all();

    const milestones = [1, 10, 50, 100, 300, 500].map((hours) => ({
      hours,
      reached: stats.totalInputHours >= hours,
      progressPct: Math.min(100, Math.round((stats.totalInputHours / hours) * 100))
    }));

    const totalStars = (db.db.prepare('SELECT COALESCE(SUM(bonus_stars), 0) AS stars FROM study_logs').get() as { stars: number }).stars;

    const aiPackRows = db.db.prepare(`
      SELECT p.episode_id, p.key_words_json, e.title AS episode_title, e.episode_num, s.title AS series_title
      FROM episode_ai_packs p
      JOIN episodes e ON e.id = p.episode_id
      JOIN series s ON s.id = e.series_id
      ORDER BY p.updated_at DESC
      LIMIT 12
    `).all() as Array<{
      episode_id: number;
      key_words_json: string;
      episode_title: string;
      episode_num: number;
      series_title: string;
    }>;

    const aiWords = aiPackRows.flatMap((row) => {
      const words = JSON.parse(row.key_words_json) as Array<{
        word: string;
        phonetic: string;
        explanationEn: string;
        explanationZh: string;
        startSec: number | null;
      }>;
      return words.slice(0, 6).map((w) => ({
        episodeId: row.episode_id,
        episodeTitle: row.episode_title,
        episodeNum: row.episode_num,
        seriesTitle: row.series_title,
        word: w.word,
        phonetic: w.phonetic,
        explanationEn: w.explanationEn,
        explanationZh: w.explanationZh,
        startSec: w.startSec
      }));
    });

    res.json({
      stats,
      totalStars,
      milestones,
      recentLogs: [...recentLogs].reverse(),
      completedSeries,
      savedSentences,
      aiWords
    });
  });

  router.post('/sentences', (req, res) => {
    const { episodeId, startSec, endSec, text } = (req.body ?? {}) as {
      episodeId?: number;
      startSec?: number;
      endSec?: number;
      text?: string;
    };
    if (!episodeId || !text?.trim()) {
      res.status(400).json({ error: '缺少句子内容' });
      return;
    }
    const info = db.db.prepare(`
      INSERT INTO saved_sentences (episode_id, start_sec, end_sec, text)
      VALUES (?, ?, ?, ?)
    `).run(episodeId, Number(startSec) || 0, Number(endSec) || 0, text.trim());

    const row = db.db.prepare('SELECT * FROM saved_sentences WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ sentence: row });
  });

  router.delete('/sentences/:id', (req, res) => {
    db.db.prepare('DELETE FROM saved_sentences WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/tts', async (req, res) => {
    const rawText = String(req.query.text ?? '');
    const normalized = edgeTts.normalizeText(rawText);
    if (!normalized) {
      res.status(400).json({ error: '缺少朗读文本' });
      return;
    }
    if (normalized.length > MAX_TTS_TEXT_LENGTH) {
      res.status(400).json({ error: `朗读文本过长（最多 ${MAX_TTS_TEXT_LENGTH} 字符）` });
      return;
    }

    try {
      const { filePath } = await edgeTts.getOrSynthesizeMp3(normalized);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(filePath);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : '语音合成失败'
      });
    }
  });

  return router;
}

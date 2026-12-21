import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface SeriesRow {
  id: number;
  title: string;
  level: number;
  storage_mode: string;
  dir_path: string;
  cover_path: string | null;
  preferred_audio_track: number | null;
  preferred_audio_lang: string;
  episode_count: number;
  is_primary_quest: number;
  updated_at: string;
}

export interface EpisodeRow {
  id: number;
  series_id: number;
  episode_num: number;
  title: string;
  storage_mode: string;
  file_path: string;
  fs_id: string | null;
  file_ext: string;
  size_bytes: number;
  duration_sec: number;
  thumb_url: string | null;
  cached_thumb_path: string | null;
  subtitle_source_path: string | null;
  cache_status: string;
  cache_error: string | null;
  cached_video_path: string | null;
  cached_audio_path: string | null;
  cached_vtt_path: string | null;
  audio_tracks_json: string | null;
  watch_count: number;
  listen_count: number;
  last_position_sec: number;
  in_audio_pool: number;
  first_watched_at: string | null;
  last_accessed_at: string | null;
  updated_at: string;
}

export interface DailyTaskRow {
  id: number;
  task_date: string;
  task_type: string;
  episode_id: number;
  sort_order: number;
  completed: number;
  completed_at: string | null;
}

export interface StudyLogRow {
  log_date: string;
  screen_seconds: number;
  audio_seconds: number;
  bonus_screen_minutes: number;
  quests_completed: number;
  bonus_stars: number;
}

export interface SavedSentenceRow {
  id: number;
  episode_id: number;
  start_sec: number;
  end_sec: number;
  text: string;
  created_at: string;
}

export function hashSecret(raw: string, salt = 'kid-english-cinema-v1'): string {
  return crypto.createHash('sha256').update(`${salt}:${raw}`).digest('hex');
}

export function getTodayDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class AppDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath?: string) {
    const resolved = dbPath ?? process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/app.sqlite');
    this.dbPath = resolved;
    if (resolved !== ':memory:') {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
    }
    this.db = new DatabaseSync(resolved);
    this.initSchema();
    this.seedDefaultSettings();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS series (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        level INTEGER NOT NULL DEFAULT 1,
        storage_mode TEXT NOT NULL,
        dir_path TEXT NOT NULL UNIQUE,
        cover_path TEXT,
        preferred_audio_track INTEGER,
        preferred_audio_lang TEXT DEFAULT 'eng',
        episode_count INTEGER DEFAULT 0,
        is_primary_quest INTEGER DEFAULT 0,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS episodes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
        episode_num INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL,
        storage_mode TEXT NOT NULL,
        file_path TEXT NOT NULL UNIQUE,
        fs_id TEXT,
        file_ext TEXT NOT NULL,
        size_bytes INTEGER DEFAULT 0,
        duration_sec REAL DEFAULT 0,
        thumb_url TEXT,
        cached_thumb_path TEXT,
        subtitle_source_path TEXT,
        cache_status TEXT NOT NULL DEFAULT 'none',
        cache_error TEXT,
        cached_video_path TEXT,
        cached_audio_path TEXT,
        cached_vtt_path TEXT,
        audio_tracks_json TEXT,
        watch_count INTEGER DEFAULT 0,
        listen_count INTEGER DEFAULT 0,
        last_position_sec REAL DEFAULT 0,
        in_audio_pool INTEGER DEFAULT 0,
        first_watched_at TEXT,
        last_accessed_at TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS daily_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_date TEXT NOT NULL,
        task_type TEXT NOT NULL,
        episode_id INTEGER NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
        sort_order INTEGER DEFAULT 0,
        completed INTEGER DEFAULT 0,
        completed_at TEXT,
        UNIQUE(task_date, task_type, episode_id)
      );

      CREATE TABLE IF NOT EXISTS study_logs (
        log_date TEXT PRIMARY KEY,
        screen_seconds INTEGER DEFAULT 0,
        audio_seconds INTEGER DEFAULT 0,
        bonus_screen_minutes INTEGER DEFAULT 0,
        quests_completed INTEGER DEFAULT 0,
        bonus_stars INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS saved_sentences (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        episode_id INTEGER NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
        start_sec REAL NOT NULL,
        end_sec REAL NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS episode_ai_packs (
        episode_id INTEGER PRIMARY KEY REFERENCES episodes(id) ON DELETE CASCADE,
        model_name TEXT NOT NULL,
        summary_en TEXT NOT NULL,
        summary_zh TEXT NOT NULL,
        key_words_json TEXT NOT NULL,
        key_phrases_json TEXT NOT NULL,
        quiz_questions_json TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS ai_quiz_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        episode_id INTEGER NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
        score INTEGER NOT NULL,
        total_questions INTEGER NOT NULL,
        stars_earned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS immersion_slot_logs (
        log_date TEXT NOT NULL,
        slot_id TEXT NOT NULL,
        completed_seconds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (log_date, slot_id)
      );
    `);

    // Idempotent column upgrades for existing SQLite databases
    this.ensureColumn('episodes', 'first_watched_at', 'TEXT');
    this.ensureColumn('study_logs', 'bonus_stars', 'INTEGER DEFAULT 0');
    this.db.exec(`
      UPDATE episodes
      SET first_watched_at = updated_at
      WHERE watch_count > 0 AND first_watched_at IS NULL;
    `);
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private seedDefaultSettings(): void {
    const defaults: Record<string, string> = {
      require_family_password: process.env.REQUIRE_FAMILY_PASSWORD ?? '0',
      family_password_hash: hashSecret(process.env.FAMILY_ACCESS_PASSWORD || '123456'),
      parent_pin_hash: hashSecret(process.env.INITIAL_PARENT_PIN || '886699'),
      session_secret: crypto.randomBytes(24).toString('hex'),
      daily_screen_limit_min: '30',
      curfew_enabled: '0',
      curfew_start: '21:30',
      curfew_end: '07:00',
      default_subtitle_mode: 'hidden',
      auto_quest_enabled: '1',
      storage_mode: process.env.STORAGE_MODE || 'local',
      local_media_root: process.env.LOCAL_MEDIA_ROOT || path.resolve(process.cwd(), 'data/local-netdisk'),
      baidu_root_path: process.env.BAIDU_ROOT_PATH || '/英语动画',
      cache_max_gb: process.env.CACHE_MAX_GB || '20',
      baidu_app_key: process.env.BAIDU_APP_KEY || '',
      baidu_secret_key: process.env.BAIDU_SECRET_KEY || '',
      baidu_redirect_uri: 'oob',
      baidu_access_token: '',
      baidu_refresh_token: '',
      baidu_token_expires_at: '0',
      whisper_api_base_url: process.env.WHISPER_API_BASE_URL || '',
      whisper_api_key: process.env.WHISPER_API_KEY || '',
      whisper_model: process.env.WHISPER_MODEL || 'whisper-large-v3',
      llm_api_base_url: process.env.LLM_API_BASE_URL || '',
      llm_api_key: process.env.LLM_API_KEY || '',
      llm_model: process.env.LLM_MODEL || 'deepseek-chat',
      tts_voice: 'en-US-AvaMultilingualNeural',
      tts_rate: 'default',
      immersion_preset: 'standard',
      immersion_morning_enabled: '1',
      immersion_morning_min: '10',
      immersion_afternoon_enabled: '1',
      immersion_afternoon_min: '15',
      immersion_bedtime_enabled: '1',
      immersion_bedtime_min: '15',
      immersion_fallback_series_id: ''
    };

    const stmt = this.db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(defaults)) {
      stmt.run(k, v);
    }
  }

  public getSetting(key: string, fallback = ''): string {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : fallback;
  }

  public setSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  public getAllSettings(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const result: Record<string, string> = {};
    for (const row of rows) {
      result[row.key] = row.value;
    }
    return result;
  }

  public getOrCreateStudyLog(logDate: string): StudyLogRow {
    this.db.prepare('INSERT OR IGNORE INTO study_logs (log_date) VALUES (?)').run(logDate);
    return this.db.prepare('SELECT * FROM study_logs WHERE log_date = ?').get(logDate) as unknown as StudyLogRow;
  }

  public close(): void {
    this.db.close();
  }
}

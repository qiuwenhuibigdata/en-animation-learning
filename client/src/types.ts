export interface AuthStatus {
  familyAuthRequired: boolean;
  familyAuthenticated: boolean;
  parentAuthenticated: boolean;
}

export interface DailyQuest {
  id: number;
  task_date: string;
  task_type: 'watch_new' | 'blind_listen' | 'intensive_repeat' | string;
  episode_id: number;
  sort_order: number;
  completed: number;
  completed_at: string | null;
  episode_title: string;
  episode_num: number;
  series_id: number;
  series_title: string;
  series_level: number;
  cache_status: string;
  duration_sec: number;
  has_subtitles: boolean;
  hasAiPack?: boolean;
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

export interface InputStats {
  totalWatchSec: number;
  totalAudioSec: number;
  totalInputSec: number;
  totalWatchHours: number;
  totalAudioHours: number;
  totalInputHours: number;
  streakDays: number;
}

export interface SeriesItem {
  id: number;
  title: string;
  level: number;
  storage_mode: string;
  dir_path: string;
  cover_path: string | null;
  preferred_audio_track: number | null;
  episode_count: number;
  is_primary_quest: number;
  watched_count?: number;
  first_episode_id?: number | null;
}

export interface EpisodeItem {
  id: number;
  series_id: number;
  episode_num: number;
  title: string;
  storage_mode: string;
  file_path: string;
  file_ext: string;
  size_bytes: number;
  duration_sec: number;
  cache_status: string;
  cache_error: string | null;
  watch_count: number;
  listen_count: number;
  last_position_sec: number;
  in_audio_pool: number;
  isTodayQuest?: boolean;
  hasSubtitles?: boolean;
  hasCachedCache?: boolean;
  hasCachedSubtitle?: boolean;
  hasAiPack?: boolean;
  aiPackWordCount?: number;
  aiPackQuizCount?: number;
  series_title?: string;
  series_level?: number;
  audioTracks?: Array<{ audioOrder: number; language: string; title: string; codec: string }>;
}

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface SavedSentence {
  id: number;
  episode_id: number;
  start_sec: number;
  end_sec: number;
  text: string;
  created_at: string;
  episode_title?: string;
  episode_num?: number;
  series_title?: string;
  series_level?: number;
}

export interface AiKeyWord {
  word: string;
  phonetic: string;
  partOfSpeech: string;
  explanationEn: string;
  explanationZh: string;
  exampleEn: string;
  startSec: number | null;
  endSec: number | null;
  memoryTipEn: string;
  memoryTipZh: string;
}

export interface AiKeyPhrase {
  phrase: string;
  usageEn: string;
  usageZh: string;
  exampleEn: string;
  startSec: number | null;
  endSec: number | null;
}

export interface AiQuizQuestion {
  id: string;
  questionEn: string;
  questionZh: string;
  options: string[];
  correctIndex: number;
  feedbackEn: string;
  feedbackZh: string;
  clipStartSec: number | null;
}

export interface AiStudyPack {
  episodeId: number;
  modelName: string;
  summaryEn: string;
  summaryZh: string;
  keyWords: AiKeyWord[];
  keyPhrases: AiKeyPhrase[];
  quizQuestions: AiQuizQuestion[];
  updatedAt: string;
}

export interface QuizSubmitResult {
  score: number;
  totalQuestions: number;
  newStarsEarned: number;
  totalStarsForEpisode: number;
  results: Array<{
    questionId: string;
    correct: boolean;
    selectedIndex: number;
    correctIndex: number;
    feedbackEn: string;
    feedbackZh: string;
    clipStartSec: number | null;
  }>;
}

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
  id: 'morning' | 'afternoon' | 'bedtime';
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

export interface KidHomeData {
  today: string;
  quests: DailyQuest[];
  screenTime: ScreenTimeStatus;
  stats: InputStats;
  totalStars: number;
  aiPackEpisodeIds: number[];
  immersionPlan: DailyImmersionPlan;
  defaultSubtitleMode: 'hidden' | 'en';
  audioPoolCount: number;
  series: SeriesItem[];
}

export interface EpisodePlayerData {
  episode: EpisodeItem;
  series: SeriesItem;
  permissions: {
    video: { allowed: boolean; reason?: string; code?: string };
    audio: { allowed: boolean; reason?: string; code?: string };
  };
  todayTasks: DailyQuest[];
  screenTime: ScreenTimeStatus;
  defaultSubtitleMode: 'hidden' | 'en';
  cues: SubtitleCue[];
  savedSentences: SavedSentence[];
  aiStudyPack: AiStudyPack | null;
  bestQuizAttempt: { score: number; total_questions: number; stars_earned: number; created_at: string } | null;
  nextEpisode: { id: number; title: string; episode_num: number } | null;
}

export interface AchievementsData {
  stats: InputStats;
  totalStars: number;
  milestones: Array<{ hours: number; reached: boolean; progressPct: number }>;
  recentLogs: Array<{ log_date: string; screen_seconds: number; audio_seconds: number; quests_completed: number }>;
  completedSeries: Array<{ id: number; title: string; level: number; episode_count: number; watched_episodes: number }>;
  savedSentences: SavedSentence[];
  aiWords: Array<{
    episodeId: number;
    episodeTitle: string;
    episodeNum: number;
    seriesTitle: string;
    word: string;
    phonetic: string;
    explanationEn: string;
    explanationZh: string;
    startSec: number | null;
  }>;
}

export interface ParentDashboardData {
  today: string;
  quests: DailyQuest[];
  screenTime: ScreenTimeStatus;
  stats: InputStats;
  recentLogs: Array<{ log_date: string; screen_seconds: number; audio_seconds: number; quests_completed: number }>;
  cache: {
    runningEpisodeId: number | null;
    queuedEpisodeIds: number[];
    totalCacheBytes: number;
    videoCacheBytes: number;
    audioCacheBytes: number;
    maxCacheBytes: number;
  };
  baidu: {
    connected: boolean;
    appKeyConfigured: boolean;
    appKey: string;
    redirectUri: string;
    rootPath: string;
    expiresAt: number;
  };
  llm: {
    baseUrl: string;
    apiKeyConfigured: boolean;
    model: string;
  };
  immersion: {
    preset: 'standard' | 'intensive';
    morningEnabled: boolean;
    morningMin: number;
    afternoonEnabled: boolean;
    afternoonMin: number;
    bedtimeEnabled: boolean;
    bedtimeMin: number;
    fallbackSeriesId: string;
  };
  settings: {
    storage_mode: 'local' | 'baidu';
    local_media_root: string;
    baidu_root_path: string;
    daily_screen_limit_min: number;
    curfew_enabled: boolean;
    curfew_start: string;
    curfew_end: string;
    default_subtitle_mode: 'hidden' | 'en';
    auto_quest_enabled: boolean;
    require_family_password: boolean;
    cache_max_gb: number;
    whisper_api_base_url: string;
    whisper_api_key_configured: boolean;
    whisper_model: string;
  };
  series: SeriesItem[];
  episodes: EpisodeItem[];
}

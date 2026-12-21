import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  Headphones,
  ListMusic,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipForward,
  Sparkles,
  Star,
  Subtitles
} from 'lucide-react';
import { apiRequest, formatDuration, reportError } from '../api';
import { AiStudyModal, type ClipPreviewRequest } from '../components/AiStudyModal';
import { OrangePupAvatar } from '../components/HeelerMascots';
import { PlaybackTimeTracker } from '../playbackTracker';
import type { EpisodePlayerData, SavedSentence, SubtitleCue } from '../types';

interface ActiveClipState {
  startSec: number;
  endSec: number;
  label: string;
  sourceTab: 'words' | 'phrases' | 'quiz';
  ended: boolean;
  returnWasWarmup: boolean;
}

function sourceTabReturnLabel(tab: 'words' | 'phrases' | 'quiz'): string {
  if (tab === 'phrases') return '返回短句卡 Back to Phrases';
  if (tab === 'quiz') return '返回小测试 Back to Quiz';
  return '返回单词卡 Back to Words';
}

interface Props {
  episodeId: number;
  initialMode?: 'video' | 'audio';
  initialSeekSec?: number;
  slotId?: 'morning' | 'afternoon' | 'bedtime';
  onBack: () => void;
  onSwitchEpisode: (episodeId: number, mode?: 'video' | 'audio') => void;
}

const SPEEDS = [0.8, 0.9, 1.0];

export const PlayerView: React.FC<Props> = ({
  episodeId,
  initialMode = 'video',
  initialSeekSec,
  slotId,
  onBack,
  onSwitchEpisode
}) => {
  const [data, setData] = useState<EpisodePlayerData | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'video' | 'audio'>(initialMode);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [showSubtitles, setShowSubtitles] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [aiModalState, setAiModalState] = useState<{
    open: boolean;
    tab: 'words' | 'phrases' | 'quiz';
    isWarmup: boolean;
  }>({ open: false, tab: 'words', isWarmup: false });
  const [activeClip, setActiveClip] = useState<ActiveClipState | null>(null);

  // A-B Loop & Sentence Loop state
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopCueIndex, setLoopCueIndex] = useState<number | null>(null);

  // Notifications & Eye-care countdown
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [eyeCareCountdown, setEyeCareCountdown] = useState<number | null>(null);
  const [savedSentences, setSavedSentences] = useState<SavedSentence[]>([]);
  const [remainingScreenSec, setRemainingScreenSec] = useState<number>(1800);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(initialSeekSec ?? null);
  const shouldAutoPlayRef = useRef<boolean>(false);
  const trackerRef = useRef<PlaybackTimeTracker>(new PlaybackTimeTracker());
  const latestPosRef = useRef<number>(0);
  const latestDurRef = useRef<number>(0);
  const eyeCareCountdownRef = useRef<number | null>(null);
  const completionSentRef = useRef<boolean>(false);

  eyeCareCountdownRef.current = eyeCareCountdown;

  useEffect(() => {
    setError('');
    setData(null);
    setActiveClip(null);
    setLoopA(null);
    setLoopB(null);
    setLoopCueIndex(null);
    setEyeCareCountdown(null);
    latestPosRef.current = 0;
    latestDurRef.current = 0;
    trackerRef.current.reset();
    completionSentRef.current = false;
    pendingSeekRef.current = initialSeekSec ?? null;

    apiRequest<EpisodePlayerData>(`/api/kid/episodes/${episodeId}`)
      .then((res) => {
        setData(res);
        setSavedSentences(res.savedSentences);
        setRemainingScreenSec(res.screenTime.remainingScreenSec);
        setShowSubtitles(res.defaultSubtitleMode === 'en');
        if (initialSeekSec === undefined && res.episode.last_position_sec > 2) {
          pendingSeekRef.current = res.episode.last_position_sec;
        }
        if (initialMode === 'video' && !res.permissions.video.allowed) {
          if (res.permissions.audio.allowed) {
            setMode('audio');
            setBannerMsg(res.permissions.video.reason || '已切换为护眼纯听模式 · Switched to Audio-Only Mode');
          } else {
            setError(res.permissions.video.reason || '当前暂不可播放 · Currently unavailable');
          }
        } else {
          setMode(initialMode);
          if (res.aiStudyPack && initialMode === 'video' && initialSeekSec === undefined) {
            setAiModalState({ open: true, tab: 'words', isWarmup: true });
          } else {
            setAiModalState({ open: false, tab: 'words', isWarmup: false });
          }
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : '加载剧集失败 · Failed to load episode'));
  }, [episodeId, initialMode, initialSeekSec]);

  const activeCue: SubtitleCue | null = useMemo(() => {
    if (!data?.cues.length) return null;
    return data.cues.find((c) => currentTime >= c.startSec && currentTime <= c.endSec + 0.15) ?? null;
  }, [data?.cues, currentTime]);

  useEffect(() => {
    if (!data || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `E${String(data.episode.episode_num).padStart(2, '0')} · ${data.episode.title}`,
      artist: `${data.series.title} (Level ${data.series.level})`,
      album: 'KidEnglish Cinema · Heeler House',
      artwork: [{ src: `/api/media/thumb/${data.episode.id}`, sizes: '640x360', type: 'image/jpeg' }]
    });
    navigator.mediaSession.setActionHandler('play', () => void mediaRef.current?.play());
    navigator.mediaSession.setActionHandler('pause', () => mediaRef.current?.pause());
    navigator.mediaSession.setActionHandler('seekbackward', () => {
      if (mediaRef.current) mediaRef.current.currentTime = Math.max(0, mediaRef.current.currentTime - 5);
    });
    navigator.mediaSession.setActionHandler('seekforward', () => {
      if (mediaRef.current) mediaRef.current.currentTime = Math.min(duration || 9999, mediaRef.current.currentTime + 10);
    });
  }, [data, duration]);

  const activeEpisodeId = data?.episode.id;

  const sendProgress = useCallback(
    async (
      deltaSec: number,
      completed = false,
      opts?: { episodeId?: number; mode?: 'video' | 'audio'; keepalive?: boolean }
    ) => {
      const targetEpisodeId = opts?.episodeId ?? activeEpisodeId;
      if (!targetEpisodeId) return;
      const targetMode = opts?.mode ?? mode;
      const el = mediaRef.current;
      const pos = el ? el.currentTime : latestPosRef.current;
      const dur = el && Number.isFinite(el.duration) ? el.duration : latestDurRef.current;
      try {
        const res = await apiRequest<{
          questCompletedNow: boolean;
          libraryJustUnlocked: boolean;
          shouldSwitchToAudioOnly: boolean;
          screenTime: { remainingScreenSec: number };
        }>('/api/kid/progress', {
          method: 'POST',
          silent: true,
          keepalive: opts?.keepalive,
          body: JSON.stringify({
            episodeId: targetEpisodeId,
            mode: targetMode,
            slotId,
            deltaSec,
            positionSec: pos,
            durationSec: dur,
            completed
          })
        });
        setRemainingScreenSec(res.screenTime.remainingScreenSec);

        if (res.libraryJustUnlocked) {
          setBannerMsg('太棒了！今日午后闯关全部完成，自由片库已解锁！· Backyard Library UNLOCKED!');
        } else if (res.questCompletedNow) {
          setBannerMsg('闯关完成！本集已加入磨耳朵电台 · Quest Completed!');
        }

        if (res.shouldSwitchToAudioOnly && targetMode === 'video' && eyeCareCountdownRef.current === null) {
          setEyeCareCountdown(5);
        }
      } catch {
        // ignore transient network errors
      }
    },
    [activeEpisodeId, mode, slotId]
  );

  const flushProgress = useCallback(
    async (opts: { completed?: boolean; keepActive?: boolean; keepalive?: boolean } = {}) => {
      const delta = trackerRef.current.collect(Date.now(), opts.keepActive ?? true);
      if (delta > 0 || opts.completed) {
        await sendProgress(delta, Boolean(opts.completed), { keepalive: opts.keepalive });
      }
    },
    [sendProgress]
  );

  useEffect(() => {
    if (!playing || !activeEpisodeId) return;
    const epId = activeEpisodeId;
    const activeMode = mode;
    trackerRef.current.start(Date.now());

    const timer = window.setInterval(() => {
      const el = mediaRef.current;
      if (el && (el.paused || el.ended)) {
        trackerRef.current.pause(Date.now());
        return;
      }
      const delta = trackerRef.current.collect(Date.now(), true);
      if (delta > 0) {
        void sendProgress(delta, false, { episodeId: epId, mode: activeMode });
      }
    }, 5000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        const delta = trackerRef.current.collect(Date.now(), true);
        if (delta > 0) {
          void sendProgress(delta, false, { episodeId: epId, mode: activeMode, keepalive: true });
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      const remaining = trackerRef.current.pause(Date.now());
      if (remaining > 0) {
        void sendProgress(remaining, false, { episodeId: epId, mode: activeMode, keepalive: true });
      }
    };
  }, [playing, activeEpisodeId, mode, slotId, sendProgress]);

  useEffect(() => {
    if (eyeCareCountdown === null) return;
    if (eyeCareCountdown <= 0) {
      const el = mediaRef.current;
      if (el) {
        pendingSeekRef.current = el.currentTime;
        shouldAutoPlayRef.current = !el.paused;
      }
      setMode('audio');
      setEyeCareCountdown(null);
      setBannerMsg('已切换至睡前纯音频模式，继续闭眼听完故事吧！· Sleepytime Audio Mode');
      return;
    }
    const t = window.setTimeout(() => setEyeCareCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(t);
  }, [eyeCareCountdown]);

  useEffect(() => {
    if (mediaRef.current) {
      mediaRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, mode]);

  const handleLoadedMetadata = () => {
    const el = mediaRef.current;
    if (!el) return;
    const resolvedDur = Number.isFinite(el.duration) ? el.duration : 0;
    latestDurRef.current = resolvedDur;
    setDuration(resolvedDur);
    el.playbackRate = playbackRate;
    if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
      el.currentTime = Math.min(pendingSeekRef.current, Math.max(0, el.duration - 0.5));
      latestPosRef.current = el.currentTime;
      pendingSeekRef.current = null;
    }
    if (shouldAutoPlayRef.current) {
      shouldAutoPlayRef.current = false;
      void el.play().catch(() => undefined);
    }
  };

  const handleTimeUpdate = () => {
    const el = mediaRef.current;
    if (!el) return;
    const t = el.currentTime;
    latestPosRef.current = t;
    setCurrentTime(t);

    if (activeClip && t >= activeClip.endSec) {
      el.pause();
      el.currentTime = activeClip.endSec;
      latestPosRef.current = activeClip.endSec;
      setCurrentTime(activeClip.endSec);
      if (!activeClip.ended) {
        setActiveClip((prev) => (prev ? { ...prev, ended: true } : null));
      }
      return;
    }

    if (loopCueIndex !== null && data?.cues[loopCueIndex]) {
      const cue = data.cues[loopCueIndex];
      if (t >= cue.endSec + 0.15) {
        el.currentTime = cue.startSec;
      }
    } else if (loopA !== null && loopB !== null && t >= loopB) {
      el.currentTime = loopA;
    }

    if (!completionSentRef.current && el.duration > 0 && t >= el.duration * 0.85) {
      completionSentRef.current = true;
      void flushProgress({ completed: true, keepActive: true });
    }
  };

  const startClipPreview = (req: ClipPreviewRequest) => {
    const cues = data?.cues ?? [];
    const matchedIdx = cues.findIndex(
      (c) => Math.abs(c.startSec - req.startSec) < 0.8 || (req.startSec >= c.startSec && req.startSec <= c.endSec)
    );
    const matchedCue = matchedIdx >= 0 ? cues[matchedIdx] : null;
    const nextCue = matchedIdx >= 0 ? cues[matchedIdx + 1] : undefined;

    const clipStart = Math.max(0, req.startSec - 0.15);
    let rawEnd: number;
    if (req.endSec != null && req.endSec > req.startSec + 0.4) {
      rawEnd = req.endSec;
    } else if (matchedCue) {
      if (
        req.sourceTab === 'quiz' &&
        matchedCue.endSec - matchedCue.startSec < 3.5 &&
        nextCue &&
        nextCue.startSec - matchedCue.endSec <= 1.5
      ) {
        rawEnd = Math.min(req.startSec + 8, nextCue.endSec);
      } else {
        rawEnd = matchedCue.endSec;
      }
    } else {
      rawEnd = req.startSec + (req.sourceTab === 'quiz' ? 6.0 : 4.5);
    }

    const maxDur = duration > 0 ? duration : rawEnd + 0.3;
    const clipEnd = Math.min(maxDur, Math.max(clipStart + 1.2, rawEnd + 0.25));

    setLoopA(null);
    setLoopB(null);
    setLoopCueIndex(null);
    const returnWasWarmup = aiModalState.isWarmup;
    setActiveClip({
      startSec: clipStart,
      endSec: clipEnd,
      label: req.label,
      sourceTab: req.sourceTab,
      ended: false,
      returnWasWarmup
    });
    setAiModalState((s) => ({ ...s, open: false, tab: req.sourceTab }));

    const el = mediaRef.current;
    if (el && el.readyState >= 1) {
      el.currentTime = clipStart;
      setCurrentTime(clipStart);
      void el.play().catch(() => undefined);
    } else {
      pendingSeekRef.current = clipStart;
      shouldAutoPlayRef.current = true;
      if (el) {
        el.currentTime = clipStart;
        void el.play().catch(() => undefined);
      }
    }
  };

  const replayActiveClip = () => {
    if (!activeClip || !mediaRef.current) return;
    const el = mediaRef.current;
    setActiveClip((prev) => (prev ? { ...prev, ended: false } : null));
    el.currentTime = activeClip.startSec;
    setCurrentTime(activeClip.startSec);
    void el.play().catch(() => undefined);
  };

  const returnToStudyCards = () => {
    mediaRef.current?.pause();
    const sourceTab = activeClip?.sourceTab ?? aiModalState.tab;
    const wasWarmup = activeClip?.returnWasWarmup ?? false;
    setActiveClip(null);
    setAiModalState({ open: true, tab: sourceTab, isWarmup: wasWarmup });
  };

  const continueFullVideo = () => {
    setActiveClip(null);
    if (mediaRef.current?.paused) {
      void mediaRef.current.play().catch(() => undefined);
    }
  };

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      if (activeClip?.ended) {
        replayActiveClip();
        return;
      }
      void el.play();
    } else {
      el.pause();
    }
  };

  const seekRelative = (delta: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || 9999, el.currentTime + delta));
  };

  const handleABButton = () => {
    setLoopCueIndex(null);
    if (loopA === null) {
      setLoopA(currentTime);
      setLoopB(null);
    } else if (loopB === null) {
      const end = currentTime > loopA + 0.5 ? currentTime : loopA + 3;
      setLoopB(end);
      if (mediaRef.current) mediaRef.current.currentTime = loopA;
    } else {
      setLoopA(null);
      setLoopB(null);
    }
  };

  const switchMode = (target: 'video' | 'audio') => {
    if (target === mode) return;
    if (target === 'video' && remainingScreenSec <= 0) {
      setBannerMsg('今日护眼看屏时长已用完，请继续用纯音频听完故事吧！· Screen limit reached');
      return;
    }
    const el = mediaRef.current;
    if (el) {
      pendingSeekRef.current = el.currentTime;
      shouldAutoPlayRef.current = !el.paused;
    }
    setMode(target);
  };

  const jumpToCue = (cue: SubtitleCue, enableLoop = false) => {
    const el = mediaRef.current;
    if (!el) return;
    setLoopA(null);
    setLoopB(null);
    setLoopCueIndex(enableLoop ? cue.index : null);
    el.currentTime = cue.startSec;
    if (el.paused) void el.play();
  };

  const toggleSaveSentence = async (cue: SubtitleCue) => {
    if (!data) return;
    const existing = savedSentences.find((s) => Math.abs(s.start_sec - cue.startSec) < 0.2 && s.text === cue.text);
    try {
      if (existing) {
        await apiRequest(`/api/kid/sentences/${existing.id}`, { method: 'DELETE' });
        setSavedSentences((prev) => prev.filter((s) => s.id !== existing.id));
      } else {
        const res = await apiRequest<{ sentence: SavedSentence }>('/api/kid/sentences', {
          method: 'POST',
          body: JSON.stringify({
            episodeId: data.episode.id,
            startSec: cue.startSec,
            endSec: cue.endSec,
            text: cue.text
          })
        });
        setSavedSentences((prev) => [...prev, res.sentence]);
      }
    } catch (err) {
      reportError(err, '收藏句子操作失败');
    }
  };

  if (error) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-4 text-center p-6">
        <OrangePupAvatar className="w-20 h-20" />
        <div className="text-xl font-black text-[#C94444]">{error}</div>
        <button
          onClick={onBack}
          className="px-6 py-3 rounded-2xl heeler-btn-blue font-black cursor-pointer"
        >
          返回布鲁伊小屋 · Back Home
        </button>
      </div>
    );
  }

  if (!data) {
    return <div className="min-h-[60vh] flex items-center justify-center text-[#526A88] font-bold">正在加载剧集... · Loading episode...</div>;
  }

  const mediaUrl = mode === 'video' ? `/api/media/video/${data.episode.id}` : `/api/media/audio/${data.episode.id}`;

  return (
    <div className="space-y-4 pb-8">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={async () => {
            mediaRef.current?.pause();
            await flushProgress({ keepActive: false });
            onBack();
          }}
          className="px-4 py-2.5 rounded-2xl bg-white hover:bg-[#EBF6FF] border-2 border-[#BFE0FA] text-[#1E3554] font-extrabold text-sm flex items-center gap-2 cursor-pointer shadow-sm"
        >
          <ArrowLeft className="w-4 h-4 text-[#4A9BE8]" />
          返回 Back
        </button>

        <div className="flex-1 min-w-0 px-2">
          <div className="text-xs font-extrabold text-[#4A9BE8] truncate">
            {data.series.title} · Level {data.series.level}
          </div>
          <h1 className="text-base md:text-lg font-black text-[#1E3554] truncate">
            E{String(data.episode.episode_num).padStart(2, '0')} · {data.episode.title}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <div className="px-3 py-1.5 rounded-full bg-white border-2 border-[#BDE0FA] text-xs font-extrabold text-[#2868A6] flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-[#4A9BE8]" />
            剩余看屏 {Math.ceil(remainingScreenSec / 60)}m
          </div>
          {data.nextEpisode && (
            <button
              onClick={() => onSwitchEpisode(data.nextEpisode!.id, mode)}
              className="px-3.5 py-2 rounded-2xl heeler-btn-blue text-xs font-black flex items-center gap-1.5 cursor-pointer"
            >
              下一集 Next <SkipForward className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Banners & Eye-Care Countdown */}
      {eyeCareCountdown !== null && (
        <div className="rounded-2xl bg-[#FFF3E0] border-2 border-[#F5923E] px-5 py-3.5 text-[#8A4109] font-extrabold flex items-center justify-between shadow-sm">
          <span>护眼看屏时间已到！{eyeCareCountdown} 秒后自动切为纯音频... · Switching to Audio in {eyeCareCountdown}s</span>
          <button
            onClick={() => setEyeCareCountdown(0)}
            className="px-3.5 py-1.5 rounded-xl heeler-btn-orange text-xs font-black cursor-pointer"
          >
            立即切换 Switch Now
          </button>
        </div>
      )}

      {bannerMsg && (
        <div className="rounded-2xl bg-[#E8F9F0] border-2 border-[#7ED8AA] px-4 py-3 text-[#18683E] text-sm font-extrabold flex items-center justify-between shadow-sm">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {bannerMsg}
          </span>
          <button onClick={() => setBannerMsg(null)} className="text-xs underline ml-3 cursor-pointer shrink-0">
            知道了 OK
          </button>
        </div>
      )}

      {/* Active Study Clip Banner */}
      {activeClip && (
        <div className="rounded-2xl bg-gradient-to-r from-[#FFF7E2] to-[#EBF6FF] border-2 border-[#F5923E] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="min-w-0">
            <div className="text-xs font-black text-[#B85712]">
              {activeClip.ended ? '✅ 片段播放完毕 · Clip Finished' : '🎬 正在播放学习片段 · Playing Clip'}
            </div>
            <div className="text-sm font-black text-[#1E3554] truncate">
              「{activeClip.label}」 ({formatDuration(activeClip.startSec)} - {formatDuration(activeClip.endSec)})
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={replayActiveClip}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#FFF5E4] border-2 border-[#F8CFA0] text-[#9C470B] text-xs font-black flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重播片段 Replay
            </button>
            <button
              onClick={returnToStudyCards}
              className="px-3.5 py-1.5 rounded-xl heeler-btn-orange text-xs font-black flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {sourceTabReturnLabel(activeClip.sourceTab)}
            </button>
            <button
              onClick={continueFullVideo}
              className="px-3 py-1.5 rounded-xl heeler-btn-blue text-xs font-black flex items-center gap-1 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              继续看全集 Full Video
            </button>
          </div>
        </div>
      )}

      {/* Main Stage + Optional Interactive Transcript */}
      <div className={`grid gap-4 ${showTranscript && data.cues.length > 0 ? 'lg:grid-cols-3' : 'grid-cols-1'}`}>
        <div className={showTranscript && data.cues.length > 0 ? 'lg:col-span-2 space-y-4' : 'space-y-4'}>
          {/* Video OR Cozy Sleepytime Audio-Only Stage */}
          <div className="relative rounded-[28px] overflow-hidden bg-[#10213A] border-4 border-[#B3DCFA] shadow-xl aspect-video flex items-center justify-center">
            {mode === 'video' ? (
              <video
                key={`video-${data.episode.id}`}
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={mediaUrl}
                playsInline
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => {
                  setPlaying(false);
                  const needComplete = !completionSentRef.current;
                  completionSentRef.current = true;
                  void flushProgress({ completed: needComplete, keepActive: false });
                  if (data.aiStudyPack) {
                    setAiModalState({ open: true, tab: 'quiz', isWarmup: false });
                  }
                }}
                onClick={togglePlay}
                className="w-full h-full object-contain cursor-pointer"
              />
            ) : (
              <div className="w-full h-full sleepytime-bg relative flex flex-col items-center justify-center p-6 text-center gap-4">
                <audio
                  key={`audio-${data.episode.id}`}
                  ref={(el) => {
                    mediaRef.current = el;
                  }}
                  src={mediaUrl}
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleTimeUpdate}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => {
                    setPlaying(false);
                    const needComplete = !completionSentRef.current;
                    completionSentRef.current = true;
                    void flushProgress({ completed: needComplete, keepActive: false });
                    if (data.aiStudyPack) {
                      setAiModalState({ open: true, tab: 'quiz', isWarmup: false });
                    }
                  }}
                />
                {/* Twinkling Sleepytime Stars */}
                <Star className="w-5 h-5 text-[#FFD147] fill-[#FFD147] absolute top-6 left-10 animate-twinkle" />
                <Star className="w-4 h-4 text-[#FFE68B] fill-[#FFE68B] absolute top-12 right-14 animate-twinkle" />
                <Star className="w-3.5 h-3.5 text-[#FFD147] fill-[#FFD147] absolute bottom-10 left-16 animate-twinkle" />

                <OrangePupAvatar className="w-24 h-24 drop-shadow-lg" withHeadphones />
                <div className="space-y-1">
                  <div className="text-xs font-black tracking-widest text-[#FFD147]">
                    睡前纯音频模式 · Sleepytime Audio (支持锁屏)
                  </div>
                  <div className="text-xl font-black text-white">{data.episode.title}</div>
                </div>
                <div className="flex items-end gap-1.5 h-9">
                  {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                    <span
                      key={i}
                      style={{ animationDelay: `${i * 0.14}s` }}
                      className={`w-2 rounded-full bg-[#FFD147] ${playing ? 'h-8 audio-wave-bar' : 'h-2.5'}`}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* High-Contrast English Subtitle Overlay */}
            {showSubtitles && activeCue && (
              <div className="pointer-events-none absolute bottom-4 inset-x-4 flex justify-center">
                <div className="max-w-2xl rounded-2xl bg-[#10213A]/90 border-2 border-[#76C4FA]/40 px-5 py-2.5 text-center text-lg md:text-2xl font-extrabold text-white shadow-xl leading-snug">
                  {activeCue.text}
                </div>
              </div>
            )}

            {/* Clip Finished Overlay */}
            {activeClip?.ended && (
              <div className="absolute inset-0 bg-[#10213A]/75 backdrop-blur-xs flex flex-col items-center justify-center p-5 text-center gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-black text-[#FFD147]">片段播放完毕 · Clip Finished</div>
                  <div className="text-lg md:text-2xl font-black text-white">「{activeClip.label}」</div>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    onClick={replayActiveClip}
                    className="px-4 py-2.5 rounded-2xl bg-white hover:bg-[#FFF5E4] text-[#9C470B] text-sm font-black flex items-center gap-1.5 cursor-pointer shadow"
                  >
                    <RotateCcw className="w-4 h-4" />
                    重播片段 Replay
                  </button>
                  <button
                    onClick={returnToStudyCards}
                    className="px-5 py-2.5 rounded-2xl heeler-btn-orange text-sm font-black flex items-center gap-1.5 cursor-pointer shadow"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    {sourceTabReturnLabel(activeClip.sourceTab)}
                  </button>
                  <button
                    onClick={continueFullVideo}
                    className="px-4 py-2.5 rounded-2xl heeler-btn-blue text-sm font-black flex items-center gap-1.5 cursor-pointer shadow"
                  >
                    <Play className="w-4 h-4 fill-white" />
                    继续看全集 Continue
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Scrub Bar + Learning Controls */}
          <div className="rounded-[28px] heeler-card p-4 md:p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="relative flex items-center">
                <input
                  type="range"
                  min={0}
                  max={duration || 100}
                  step={0.1}
                  value={Math.min(currentTime, duration || 100)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (activeClip && (val < activeClip.startSec - 0.5 || val > activeClip.endSec + 0.5)) {
                      setActiveClip(null);
                    }
                    if (mediaRef.current) mediaRef.current.currentTime = val;
                    setCurrentTime(val);
                  }}
                  className="w-full accent-[#4A9BE8] h-2.5 bg-[#DCEEFD] rounded-lg cursor-pointer"
                />
                {loopA !== null && duration > 0 && (
                  <span
                    style={{ left: `${(loopA / duration) * 100}%` }}
                    className="pointer-events-none absolute -top-5 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#F5923E] text-white text-[10px] font-black"
                  >
                    A
                  </span>
                )}
                {loopB !== null && duration > 0 && (
                  <span
                    style={{ left: `${(loopB / duration) * 100}%` }}
                    className="pointer-events-none absolute -top-5 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#F5923E] text-white text-[10px] font-black"
                  >
                    B
                  </span>
                )}
              </div>
              <div className="flex justify-between text-xs font-mono font-bold text-[#526A88]">
                <span>{formatDuration(currentTime)}</span>
                <span>{formatDuration(duration)}</span>
              </div>
            </div>

            {/* Tactile iPad Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <button
                  onClick={togglePlay}
                  className="h-12 px-5 rounded-2xl heeler-btn-blue font-black flex items-center gap-2 cursor-pointer"
                >
                  {playing ? <Pause className="w-5 h-5 fill-white" /> : <Play className="w-5 h-5 fill-white" />}
                  {playing ? '暂停 Pause' : '播放 Play'}
                </button>

                <button
                  onClick={() => seekRelative(-5)}
                  className="h-12 px-4 rounded-2xl bg-[#F4FAFF] hover:bg-[#E3F2FD] border-2 border-[#BFE0FA] text-[#1E3554] font-extrabold text-sm flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4 text-[#4A9BE8]" />
                  后退 5秒
                </button>

                <button
                  onClick={handleABButton}
                  className={`h-12 px-4 rounded-2xl font-extrabold text-sm flex items-center gap-1.5 cursor-pointer border-2 ${
                    loopA !== null
                      ? 'bg-[#FFF3E0] border-[#F5923E] text-[#B85712]'
                      : 'bg-[#FFF9F0] border-[#FAD4A2] text-[#9C470B] hover:border-[#F5923E]'
                  }`}
                >
                  <Repeat className="w-4 h-4" />
                  {loopA === null ? 'A-B 复读' : loopB === null ? '设终点 B' : 'A-B 循环中'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Speed Picker */}
                <div className="flex items-center rounded-2xl bg-[#EFF7FF] p-1 border-2 border-[#CFE7FB]">
                  {SPEEDS.map((sp) => (
                    <button
                      key={sp}
                      onClick={() => setPlaybackRate(sp)}
                      className={`px-3 py-2 rounded-xl text-xs font-black cursor-pointer ${
                        playbackRate === sp ? 'bg-[#4A9BE8] text-white' : 'text-[#4B6B8F] hover:text-[#1E3554]'
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>

                {/* Blind Listen / EN Subtitles Toggle */}
                {data.cues.length > 0 && (
                  <>
                    <button
                      onClick={() => setShowSubtitles((v) => !v)}
                      className={`h-12 px-4 rounded-2xl font-extrabold text-sm flex items-center gap-1.5 cursor-pointer border-2 ${
                        showSubtitles
                          ? 'bg-[#E3F2FD] border-[#4A9BE8] text-[#1D5E9D]'
                          : 'bg-white border-[#CDE6FA] text-[#4B6B8F] hover:border-[#4A9BE8]'
                      }`}
                    >
                      <Subtitles className="w-4 h-4" />
                      {showSubtitles ? '英文字幕：开 EN' : '盲听无字幕 Blind'}
                    </button>

                    <button
                      onClick={() => setShowTranscript((v) => !v)}
                      className={`h-12 px-4 rounded-2xl font-extrabold text-sm flex items-center gap-1.5 cursor-pointer border-2 ${
                        showTranscript
                          ? 'bg-[#F3EEFF] border-[#8E6CE6] text-[#5B38B5]'
                          : 'bg-white border-[#CDE6FA] text-[#4B6B8F] hover:border-[#8E6CE6]'
                      }`}
                    >
                      <ListMusic className="w-4 h-4" />
                      台词本 Lines ({data.cues.length})
                    </button>
                  </>
                )}

                {data.aiStudyPack && (
                  <button
                    onClick={() => {
                      mediaRef.current?.pause();
                      setAiModalState((s) => ({ ...s, open: true, isWarmup: false }));
                    }}
                    className="h-12 px-4 rounded-2xl font-extrabold text-sm flex items-center gap-1.5 cursor-pointer border-2 bg-[#F3EEFF] border-[#C5B0FA] text-[#5B38B5] hover:bg-[#EAE1FF]"
                  >
                    <Sparkles className="w-4 h-4 text-[#F5923E]" />
                    单词与小测 Study ({data.aiStudyPack.keyWords.length}词)
                  </button>
                )}

                <button
                  onClick={() => switchMode(mode === 'video' ? 'audio' : 'video')}
                  className={`h-12 px-4 rounded-2xl font-black text-sm flex items-center gap-1.5 cursor-pointer ${
                    mode === 'audio'
                      ? 'heeler-btn-blue'
                      : 'heeler-btn-orange'
                  }`}
                >
                  <Headphones className="w-4 h-4" />
                  {mode === 'audio' ? '切回视频 Video' : '纯音频磨耳 Audio'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Interactive Sentence Transcript Drawer */}
        {showTranscript && data.cues.length > 0 && (
          <div className="rounded-[28px] heeler-card flex flex-col max-h-[68vh] overflow-hidden">
            <div className="p-4 border-b-2 border-[#E3F0FB] bg-[#F4FAFF] flex items-center justify-between">
              <div>
                <div className="font-black text-[#1E3554] text-sm">互动台词本 · Interactive Transcript</div>
                <div className="text-xs font-semibold text-[#526A88]">点击任意句子跳播 · 点循环可单句精听</div>
              </div>
              {loopCueIndex !== null && (
                <button
                  onClick={() => setLoopCueIndex(null)}
                  className="px-2.5 py-1 rounded-xl bg-[#FFF3E0] border border-[#FACB8E] text-[#B85712] text-xs font-black cursor-pointer"
                >
                  停止循环 Stop
                </button>
              )}
            </div>

            <div className="p-3 overflow-y-auto space-y-2 bg-white">
              {data.cues.map((cue) => {
                const isActive = activeCue?.index === cue.index;
                const isLooping = loopCueIndex === cue.index;
                const isSaved = savedSentences.some(
                  (s) => Math.abs(s.start_sec - cue.startSec) < 0.2 && s.text === cue.text
                );
                return (
                  <div
                    key={cue.index}
                    className={`rounded-2xl p-3 border-2 transition ${
                      isActive
                        ? 'bg-[#EBF6FF] border-[#4A9BE8]'
                        : 'bg-[#FAFDFE] border-[#E4F0FA] hover:border-[#B3DCFA]'
                    }`}
                  >
                    <button
                      onClick={() => jumpToCue(cue, false)}
                      className="w-full text-left text-sm font-bold text-[#1E3554] leading-relaxed cursor-pointer"
                    >
                      <span className="text-[11px] font-mono text-[#4A9BE8] mr-2">
                        {formatDuration(cue.startSec)}
                      </span>
                      {cue.text}
                    </button>
                    <div className="flex items-center justify-end gap-2 mt-2">
                      <button
                        onClick={() => jumpToCue(cue, !isLooping)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-extrabold flex items-center gap-1 cursor-pointer ${
                          isLooping
                            ? 'bg-[#F5923E] text-white'
                            : 'bg-[#EFF5FB] text-[#4B6B8F] hover:bg-[#DFECFA]'
                        }`}
                      >
                        <Repeat className="w-3 h-3" />
                        {isLooping ? '单句循环中' : '单句循环 Loop'}
                      </button>
                      <button
                        onClick={() => void toggleSaveSentence(cue)}
                        className={`p-1.5 rounded-lg cursor-pointer ${
                          isSaved ? 'bg-[#FFF5D6] text-[#E09210]' : 'bg-[#EFF5FB] text-[#7A92AD] hover:text-[#1E3554]'
                        }`}
                        title="收藏句子 · Save sentence"
                      >
                        <Star className={`w-3.5 h-3.5 ${isSaved ? 'fill-[#F7B529]' : ''}`} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {data.aiStudyPack && (
        <AiStudyModal
          key={data.episode.id}
          isOpen={aiModalState.open}
          pack={data.aiStudyPack}
          episodeId={data.episode.id}
          initialTab={aiModalState.tab}
          isWarmup={aiModalState.isWarmup}
          onClose={() => {
            const wasWarmup = aiModalState.isWarmup;
            setAiModalState((s) => ({ ...s, open: false, isWarmup: false }));
            if (wasWarmup && mediaRef.current && mediaRef.current.paused) {
              void mediaRef.current.play().catch(() => undefined);
            }
          }}
          onPlayClip={startClipPreview}
          onSavePhrase={async (text, startSec, endSec) => {
            try {
              const res = await apiRequest<{ sentence: SavedSentence }>('/api/kid/sentences', {
                method: 'POST',
                body: JSON.stringify({
                  episodeId: data.episode.id,
                  startSec,
                  endSec,
                  text
                })
              });
              setSavedSentences((prev) => [...prev, res.sentence]);
            } catch (err) {
              reportError(err, '收藏短句失败');
            }
          }}
          onStarsEarned={(stars) => {
            setBannerMsg(`太棒了！小测获得 +${stars} 颗奖励星星！· Earned +${stars} bonus stars!`);
          }}
        />
      )}
    </div>
  );
};

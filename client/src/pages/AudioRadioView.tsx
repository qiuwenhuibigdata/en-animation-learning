import React, { useEffect, useRef, useState } from 'react';
import { Headphones, Pause, Play, Repeat, SkipBack, SkipForward, Timer } from 'lucide-react';
import { apiRequest, formatDuration, reportError } from '../api';
import { OrangePupAvatar } from '../components/HeelerMascots';
import { PlaybackTimeTracker } from '../playbackTracker';
import type { EpisodeItem } from '../types';

export interface SlotRadioConfig {
  slotId: 'morning' | 'bedtime';
  title: string;
  episodes: EpisodeItem[];
  defaultSleepMin?: number | null;
}

interface Props {
  slotConfig?: SlotRadioConfig | null;
  onClearSlot?: () => void;
}

export const AudioRadioView: React.FC<Props> = ({ slotConfig, onClearSlot }) => {
  const [episodes, setEpisodes] = useState<EpisodeItem[]>(slotConfig?.episodes ?? []);
  const [loading, setLoading] = useState(!slotConfig);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [repeatOne, setRepeatOne] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState<number | null>(slotConfig?.defaultSleepMin ?? null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackerRef = useRef<PlaybackTimeTracker>(new PlaybackTimeTracker());
  const wantPlayRef = useRef<boolean>(Boolean(slotConfig));

  useEffect(() => {
    if (slotConfig) {
      wantPlayRef.current = true;
      setEpisodes(slotConfig.episodes);
      setCurrentIdx(0);
      setLoading(false);
      setSleepMinutes(slotConfig.defaultSleepMin ?? null);
      return;
    }
    setLoading(true);
    apiRequest<{ episodes: EpisodeItem[] }>('/api/kid/radio')
      .then((res) => setEpisodes(res.episodes))
      .catch((err) => reportError(err, '加载磨耳朵电台失败'))
      .finally(() => setLoading(false));
  }, [slotConfig]);

  const currentEp = episodes[currentIdx] ?? null;

  useEffect(() => {
    if (!currentEp || !wantPlayRef.current) return;
    const el = audioRef.current;
    if (!el) return;
    wantPlayRef.current = false;
    void el.play().catch(() => {
      setPlaying(false);
    });
  }, [slotConfig, currentEp?.id]);

  useEffect(() => {
    if (sleepMinutes === null) {
      setSleepRemainingSec(0);
      return;
    }
    setSleepRemainingSec(sleepMinutes * 60);
  }, [sleepMinutes]);

  useEffect(() => {
    if (sleepRemainingSec <= 0 || !playing) return;
    const t = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          audioRef.current?.pause();
          setSleepMinutes(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [sleepRemainingSec, playing]);

  useEffect(() => {
    if (!playing || !currentEp) return;
    const activeEpId = currentEp.id;
    const activeSlotId = slotConfig?.slotId;
    trackerRef.current.start(Date.now());

    const postProgress = (deltaSec: number, keepalive = false) => {
      if (deltaSec <= 0) return;
      void apiRequest('/api/kid/progress', {
        method: 'POST',
        silent: true,
        keepalive,
        body: JSON.stringify({
          episodeId: activeEpId,
          mode: 'audio',
          slotId: activeSlotId,
          deltaSec,
          positionSec: audioRef.current?.currentTime ?? 0,
          durationSec: audioRef.current && Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : 0
        })
      }).catch(() => undefined);
    };

    const timer = window.setInterval(() => {
      const el = audioRef.current;
      if (el && (el.paused || el.ended)) {
        trackerRef.current.pause(Date.now());
        return;
      }
      const delta = trackerRef.current.collect(Date.now(), true);
      postProgress(delta, false);
    }, 5000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        const delta = trackerRef.current.collect(Date.now(), true);
        postProgress(delta, true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      const remaining = trackerRef.current.pause(Date.now());
      postProgress(remaining, true);
    };
  }, [playing, currentEp?.id, slotConfig?.slotId]);

  useEffect(() => {
    if (!currentEp || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `E${String(currentEp.episode_num).padStart(2, '0')} · ${currentEp.title}`,
      artist: `${currentEp.series_title || 'Bingo Ear Radio'}`,
      album: 'KidEnglish Ear-Training Radio',
      artwork: [{ src: `/api/media/thumb/${currentEp.id}`, sizes: '640x360', type: 'image/jpeg' }]
    });
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      if (episodes.length > 0) setCurrentIdx((i) => (i + 1) % episodes.length);
    });
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      if (episodes.length > 0) setCurrentIdx((i) => (i - 1 + episodes.length) % episodes.length);
    });
  }, [currentEp, episodes.length]);

  const handleEnded = () => {
    if (!currentEp) return;
    const remaining = trackerRef.current.pause(Date.now());
    void apiRequest('/api/kid/progress', {
      method: 'POST',
      silent: true,
      body: JSON.stringify({
        episodeId: currentEp.id,
        mode: 'audio',
        slotId: slotConfig?.slotId,
        deltaSec: remaining,
        positionSec: audioRef.current?.currentTime ?? 0,
        durationSec: audioRef.current && Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : 0,
        completed: true
      })
    }).catch(() => undefined);

    if (repeatOne && audioRef.current) {
      audioRef.current.currentTime = 0;
      void audioRef.current.play().catch(() => setPlaying(false));
    } else if (episodes.length > 1) {
      wantPlayRef.current = true;
      setCurrentIdx((i) => (i + 1) % episodes.length);
    } else {
      setPlaying(false);
    }
  };

  if (loading) {
    return <div className="py-20 text-center text-[#526A88] font-bold">Loading Bingo&apos;s Ear-Training Radio...</div>;
  }

  if (episodes.length === 0) {
    return (
      <div className="rounded-[32px] bingo-card p-10 text-center space-y-4">
        <div className="flex justify-center">
          <OrangePupAvatar className="w-24 h-24" withHeadphones />
        </div>
        <h2 className="text-xl font-black text-[#1E3554]">Bingo&apos;s Ear-Training Radio is Waiting!</h2>
        <p className="text-[#526A88] font-semibold max-w-md mx-auto text-sm">
          Once you watch an episode, its English audio automatically joins this radio pool so you can review stories anytime with your ears — even with the iPad screen locked!
        </p>
      </div>
    );
  }

  const isBedtime = slotConfig?.slotId === 'bedtime';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 pb-10">
      {/* Left: Now Playing Card */}
      <div
        className={`lg:col-span-2 rounded-[32px] p-6 flex flex-col items-center text-center space-y-5 ${
          isBedtime ? 'sleepytime-bg border-2 border-[#3C5F96] text-white' : 'bingo-card text-[#1E3554]'
        }`}
      >
        <div className="flex items-center gap-2">
          <OrangePupAvatar className="w-12 h-12" withHeadphones sleepy={isBedtime} />
          <div className={`text-xs font-black uppercase tracking-widest flex items-center gap-1.5 ${isBedtime ? 'text-[#FFD147]' : 'text-[#D96B16]'}`}>
            <Headphones className="w-4 h-4" />
            {slotConfig ? slotConfig.title : "Bingo's Ear Radio"}
          </div>
        </div>

        {slotConfig && onClearSlot && (
          <button
            onClick={onClearSlot}
            className={`text-[11px] font-bold px-3 py-1 rounded-full cursor-pointer ${
              isBedtime ? 'bg-white/15 text-sky-100 hover:bg-white/25' : 'bg-white border border-[#F8CFA0] text-[#9C470B]'
            }`}
          >
            Show Full Radio Pool
          </button>
        )}

        <img
          src={`/api/media/thumb/${currentEp.id}`}
          alt={currentEp.title}
          className="w-56 h-36 rounded-2xl object-cover border-2 border-white/60 shadow-lg"
        />

        <div>
          <div className={`text-xs font-extrabold ${isBedtime ? 'text-sky-300' : 'text-[#2778C4]'}`}>
            {currentEp.series_title} · Level {currentEp.series_level}
          </div>
          <h2 className={`text-xl font-black mt-1 ${isBedtime ? 'text-white' : 'text-[#1E3554]'}`}>
            E{String(currentEp.episode_num).padStart(2, '0')} · {currentEp.title}
          </h2>
        </div>

        <audio
          key={currentEp.id}
          ref={audioRef}
          src={`/api/media/audio/${currentEp.id}`}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={handleEnded}
        />

        <div className="w-full space-y-1">
          <input
            type="range"
            min={0}
            max={duration || 100}
            value={Math.min(currentTime, duration || 100)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (audioRef.current) audioRef.current.currentTime = v;
              setCurrentTime(v);
            }}
            className="w-full accent-[#F5923E]"
          />
          <div className={`flex justify-between text-xs font-mono font-bold ${isBedtime ? 'text-sky-200' : 'text-[#526A88]'}`}>
            <span>{formatDuration(currentTime)}</span>
            <span>{formatDuration(duration)}</span>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <button
            onClick={() => {
              wantPlayRef.current = playing;
              setCurrentIdx((i) => (i - 1 + episodes.length) % episodes.length);
            }}
            className={`p-3 rounded-2xl cursor-pointer ${
              isBedtime ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-white border-2 border-[#F8CFA0] text-[#9C470B]'
            }`}
          >
            <SkipBack className="w-5 h-5" />
          </button>
          <button
            onClick={() => {
              if (!audioRef.current) return;
              if (audioRef.current.paused) void audioRef.current.play().catch(() => setPlaying(false));
              else audioRef.current.pause();
            }}
            className="w-16 h-16 rounded-full heeler-btn-orange flex items-center justify-center shadow-lg cursor-pointer"
          >
            {playing ? <Pause className="w-7 h-7 fill-white" /> : <Play className="w-7 h-7 fill-white ml-0.5" />}
          </button>
          <button
            onClick={() => {
              wantPlayRef.current = playing;
              setCurrentIdx((i) => (i + 1) % episodes.length);
            }}
            className={`p-3 rounded-2xl cursor-pointer ${
              isBedtime ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-white border-2 border-[#F8CFA0] text-[#9C470B]'
            }`}
          >
            <SkipForward className="w-5 h-5" />
          </button>
        </div>

        {/* Sleep Timer & Repeat */}
        <div className={`w-full pt-3 border-t flex flex-wrap items-center justify-between gap-2 ${isBedtime ? 'border-white/15' : 'border-[#F5DFC0]'}`}>
          <button
            onClick={() => setRepeatOne((v) => !v)}
            className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1 cursor-pointer ${
              repeatOne
                ? 'bg-[#F5923E] text-white'
                : isBedtime
                  ? 'bg-white/15 text-sky-100'
                  : 'bg-white border border-[#F8CFA0] text-[#9C470B]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            {repeatOne ? 'Repeat 1' : 'Auto Next'}
          </button>

          <div className="flex items-center gap-1.5">
            <Timer className={`w-3.5 h-3.5 ${isBedtime ? 'text-sky-200' : 'text-[#8C6D4B]'}`} />
            {[null, 15, 30, 45].map((m) => (
              <button
                key={String(m)}
                onClick={() => setSleepMinutes(m)}
                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer ${
                  sleepMinutes === m
                    ? 'bg-[#4A9BE8] text-white'
                    : isBedtime
                      ? 'bg-white/15 text-sky-100'
                      : 'bg-white border border-[#F0D9BA] text-[#7D6346]'
                }`}
              >
                {m ? `${m}m` : 'Off'}
              </button>
            ))}
          </div>
        </div>
        {sleepRemainingSec > 0 && (
          <div className={`text-xs font-mono font-bold ${isBedtime ? 'text-[#FFD147]' : 'text-[#2778C4]'}`}>
            Sleep Timer: {formatDuration(sleepRemainingSec)} remaining
          </div>
        )}
      </div>

      {/* Right: Playlist */}
      <div className="lg:col-span-3 rounded-[32px] heeler-card p-5 space-y-3">
        <h3 className="font-black text-[#1E3554] text-lg">Watched Stories Pool ({episodes.length})</h3>
        <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
          {episodes.map((ep, idx) => {
            const active = idx === currentIdx;
            return (
              <button
                key={ep.id}
                onClick={() => {
                  wantPlayRef.current = true;
                  if (idx === currentIdx) {
                    void audioRef.current?.play().catch(() => setPlaying(false));
                  } else {
                    setCurrentIdx(idx);
                  }
                }}
                className={`w-full text-left rounded-2xl p-3.5 border-2 flex items-center gap-3.5 cursor-pointer transition ${
                  active
                    ? 'bg-[#FFF5E4] border-[#F5923E]'
                    : 'bg-[#FAFDFE] border-[#DCEBF7] hover:border-[#4A9BE8]'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-xs shrink-0 ${
                    active ? 'bg-[#F5923E] text-white' : 'bg-[#EBF6FF] text-[#2778C4]'
                  }`}
                >
                  {active ? <Headphones className="w-4 h-4" /> : idx + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-extrabold text-sm text-[#1E3554] truncate">
                    E{String(ep.episode_num).padStart(2, '0')} · {ep.title}
                  </div>
                  <div className="text-xs font-semibold text-[#5A7290]">
                    {ep.series_title} · Watched {ep.watch_count}x · Listened {ep.listen_count}x
                  </div>
                </div>
                <span className="text-xs font-mono font-bold text-[#526A88]">{formatDuration(ep.duration_sec)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

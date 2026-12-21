import React, { useCallback, useEffect, useState } from 'react';
import { Award, Eye, Flame, Headphones, Lock, Star, Tv } from 'lucide-react';
import { apiRequest, reportError } from './api';
import { FamilyLoginGate } from './components/FamilyLoginGate';
import { BluePupAvatar } from './components/HeelerMascots';
import { ToastHost } from './components/ToastHost';
import { AchievementsView } from './pages/AchievementsView';
import { AudioRadioView, type SlotRadioConfig } from './pages/AudioRadioView';
import { KidHomeView } from './pages/KidHomeView';
import { ParentConsoleView } from './pages/ParentConsoleView';
import { PlayerView } from './pages/PlayerView';
import type { AuthStatus, EpisodeItem, KidHomeData } from './types';

type KidTab = 'home' | 'radio' | 'achievements';

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [routeMode, setRouteMode] = useState<'kid' | 'parent'>(() =>
    window.location.pathname.startsWith('/parent') ? 'parent' : 'kid'
  );
  const [kidTab, setKidTab] = useState<KidTab>('home');
  const [homeData, setHomeData] = useState<KidHomeData | null>(null);
  const [slotRadioConfig, setSlotRadioConfig] = useState<SlotRadioConfig | null>(null);
  const [activePlayer, setActivePlayer] = useState<{
    episodeId: number;
    mode: 'video' | 'audio';
    seekSec?: number;
    slotId?: 'morning' | 'afternoon' | 'bedtime';
  } | null>(null);

  const fetchAuth = useCallback(async () => {
    setBootError(null);
    const status = await apiRequest<AuthStatus>('/api/auth/status');
    setAuth(status);
    return status;
  }, []);

  const fetchKidHome = useCallback(async () => {
    const data = await apiRequest<KidHomeData>('/api/kid/home');
    setHomeData(data);
  }, []);

  const bootstrap = useCallback(() => {
    void fetchAuth()
      .then((status) => {
        if (status.familyAuthenticated) {
          return fetchKidHome();
        }
        return undefined;
      })
      .catch((err) => {
        setBootError(err instanceof Error ? err.message : '加载失败');
        reportError(err, '初始化连接失败');
      });
  }, [fetchAuth, fetchKidHome]);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  const navigateRoute = (target: 'kid' | 'parent') => {
    setRouteMode(target);
    window.history.pushState({}, '', target === 'parent' ? '/parent' : '/');
    if (target === 'kid' && auth?.familyAuthenticated) {
      void fetchKidHome().catch((err) => reportError(err, '加载首页失败'));
    }
  };

  let content: React.ReactNode;

  if (!auth && bootError) {
    content = (
      <div className="min-h-screen heeler-bg flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-3xl bg-[#FFF2F2] border-2 border-[#E5484D] p-6 text-center space-y-4 shadow-xl">
          <BluePupAvatar className="w-16 h-16 mx-auto" />
          <div className="text-lg font-black text-[#8F1D21]">连接后端服务失败</div>
          <p className="text-xs font-semibold text-[#8F1D21] whitespace-pre-wrap break-words bg-white/70 rounded-xl p-3 border border-[#F5B7B7]">
            {bootError}
          </p>
          <button
            onClick={bootstrap}
            className="px-5 py-2.5 rounded-2xl heeler-btn-blue text-sm font-black cursor-pointer"
          >
            重新连接
          </button>
        </div>
      </div>
    );
  } else if (!auth) {
    content = (
      <div className="min-h-screen heeler-bg flex flex-col items-center justify-center gap-3 text-[#35638E] font-bold">
        <BluePupAvatar className="w-16 h-16 animate-bounce" />
        <span>正在进入布鲁伊英语小屋... · Loading Heeler House Cinema...</span>
      </div>
    );
  } else if (auth.familyAuthRequired && !auth.familyAuthenticated) {
    content = (
      <FamilyLoginGate
        onSuccess={() => {
          void fetchAuth()
            .then(() => fetchKidHome())
            .catch((err) => reportError(err, '加载首页失败'));
        }}
      />
    );
  } else if (routeMode === 'parent') {
    content = (
      <ParentConsoleView
        parentAuthenticated={auth.parentAuthenticated}
        onAuthenticated={() => void fetchAuth().catch((err) => reportError(err, '刷新登录状态失败'))}
        onExit={() => navigateRoute('kid')}
      />
    );
  } else {
    content = (
      <div className="min-h-screen heeler-bg text-[#1E3554]">
      {/* Sunny Storybook Top Bar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b-2 border-[#CDE6FA] px-4 md:px-6 py-2.5 shadow-sm">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Bluey-Inspired Brand */}
          <button
            onClick={() => {
              setActivePlayer(null);
              setKidTab('home');
              void fetchKidHome().catch((err) => reportError(err));
            }}
            className="flex items-center gap-2.5 cursor-pointer group"
          >
            <div className="w-11 h-11 rounded-2xl bg-[#E8F5FF] border-2 border-[#9AD0FA] flex items-center justify-center shadow-sm group-hover:scale-105 transition">
              <BluePupAvatar className="w-9 h-9" />
            </div>
            <div className="text-left leading-tight">
              <span className="font-black text-lg tracking-tight text-[#1E3554] block">KidEnglish</span>
              <span className="text-[11px] font-extrabold text-[#4A9BE8] tracking-wide">Heeler House · 布鲁伊英文小屋</span>
            </div>
          </button>

          {/* Plump Tactile Navigation Tabs */}
          {!activePlayer && (
            <nav className="flex items-center gap-1.5 bg-[#EFF7FF] border-2 border-[#CFE7FB] p-1 rounded-2xl">
              <button
                onClick={() => {
                  setKidTab('home');
                  void fetchKidHome().catch((err) => reportError(err));
                }}
                className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
                  kidTab === 'home'
                    ? 'bg-[#4A9BE8] text-white shadow-sm'
                    : 'text-[#4B6B8F] hover:text-[#1E3554] hover:bg-white/70'
                }`}
              >
                <Tv className="w-4 h-4" />
                影院 Cinema
              </button>
              <button
                onClick={() => {
                  setSlotRadioConfig(null);
                  setKidTab('radio');
                }}
                className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
                  kidTab === 'radio'
                    ? 'bg-[#F5923E] text-white shadow-sm'
                    : 'text-[#4B6B8F] hover:text-[#1E3554] hover:bg-white/70'
                }`}
              >
                <Headphones className="w-4 h-4" />
                磨耳朵 Ear Radio
                {homeData && homeData.audioPoolCount > 0 && (
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded-full font-black ${
                      kidTab === 'radio' ? 'bg-white/25 text-white' : 'bg-[#FDE6C4] text-[#B85712]'
                    }`}
                  >
                    {homeData.audioPoolCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => setKidTab('achievements')}
                className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
                  kidTab === 'achievements'
                    ? 'bg-[#8E6CE6] text-white shadow-sm'
                    : 'text-[#4B6B8F] hover:text-[#1E3554] hover:bg-white/70'
                }`}
              >
                <Award className="w-4 h-4" />
                成就墙 Trophies
              </button>
            </nav>
          )}

          {/* Status Pills + Parent Lock */}
          <div className="flex items-center gap-2">
            {homeData && (
              <>
                <div className="hidden sm:flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FFF5D6] border-2 border-[#F8D06B] text-[#9A5B00] text-xs font-black">
                  <Star className="w-3.5 h-3.5 fill-[#F7B529] text-[#E09210]" />
                  {homeData.totalStars ?? 0}
                </div>
                <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EBF6FF] border-2 border-[#BDE0FA] text-[#2868A6] text-xs font-extrabold">
                  <span>{homeData.stats.totalInputHours}h 输入</span>
                </div>
                <div className="hidden md:flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FFEFE8] border-2 border-[#F8C2AD] text-[#C2532C] text-xs font-extrabold">
                  <Flame className="w-3.5 h-3.5 fill-[#F47249] text-[#D84E24]" />
                  {homeData.stats.streakDays}天
                </div>
                <div
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border-2 text-xs font-extrabold ${
                    homeData.screenTime.remainingScreenSec > 0
                      ? 'bg-[#E8F9F0] border-[#A7E5C4] text-[#1E7C4B]'
                      : 'bg-[#FFF3E0] border-[#F8C98D] text-[#B85712]'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  {homeData.screenTime.remainingScreenSec > 0
                    ? `${Math.ceil(homeData.screenTime.remainingScreenSec / 60)}m 护眼`
                    : '仅纯听 Audio'}
                </div>
              </>
            )}

            <button
              onClick={() => navigateRoute('parent')}
              title="家长控制台 · Parent Console (6位PIN码)"
              className="p-2.5 rounded-xl bg-[#EAF4FD] hover:bg-[#D7ECFC] border-2 border-[#BFE0FA] text-[#35638E] cursor-pointer transition"
            >
              <Lock className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 md:px-6 pt-6">
        {activePlayer ? (
          <PlayerView
            episodeId={activePlayer.episodeId}
            initialMode={activePlayer.mode}
            initialSeekSec={activePlayer.seekSec}
            slotId={activePlayer.slotId}
            onBack={() => {
              setActivePlayer(null);
              void fetchKidHome().catch((err) => reportError(err));
            }}
            onSwitchEpisode={(nextId, mode = 'video') =>
              setActivePlayer({ episodeId: nextId, mode, slotId: activePlayer.slotId })
            }
          />
        ) : kidTab === 'home' && homeData ? (
          <KidHomeView
            homeData={homeData}
            onRefresh={() => void fetchKidHome().catch((err) => reportError(err))}
            onPlayEpisode={(episodeId, initialMode = 'video', slotId) =>
              setActivePlayer({ episodeId, mode: initialMode, slotId })
            }
            onStartSlotRadio={(slot) => {
              const mapped: EpisodeItem[] = slot.items.map((item) => ({
                id: item.episodeId,
                series_id: item.seriesId,
                episode_num: item.episodeNum,
                title: item.title,
                storage_mode: 'local',
                file_path: '',
                file_ext: '.mp4',
                size_bytes: 0,
                duration_sec: item.durationSec,
                cache_status: item.cacheStatus,
                cache_error: null,
                watch_count: 1,
                listen_count: 0,
                last_position_sec: 0,
                in_audio_pool: 1,
                series_title: item.seriesTitle,
                series_level: item.seriesLevel
              }));
              setSlotRadioConfig({
                slotId: slot.id === 'bedtime' ? 'bedtime' : 'morning',
                title: slot.title,
                episodes: mapped,
                defaultSleepMin: slot.id === 'bedtime' ? 15 : null
              });
              setKidTab('radio');
            }}
          />
        ) : kidTab === 'radio' ? (
          <AudioRadioView
            slotConfig={slotRadioConfig}
            onClearSlot={() => setSlotRadioConfig(null)}
          />
        ) : kidTab === 'achievements' ? (
          <AchievementsView
            onJumpToSentence={(episodeId, startSec) =>
              setActivePlayer({ episodeId, mode: 'video', seekSec: startSec })
            }
          />
        ) : (
          <div className="py-20 text-center text-[#526A88] font-bold">加载中... · Loading...</div>
        )}
      </main>
    </div>
    );
  }

  return (
    <>
      <ToastHost />
      {content}
    </>
  );
}

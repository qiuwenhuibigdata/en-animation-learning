import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Headphones,
  Lock,
  Moon,
  Play,
  Sparkles,
  Star,
  Subtitles,
  Sun,
  Sunrise,
  Unlock,
  X,
  Zap
} from 'lucide-react';
import { apiRequest, formatDuration, reportError } from '../api';
import { BluePupAvatar, KeepyUppyBalloon, OrangePupAvatar, PawBadge } from '../components/HeelerMascots';
import type { EpisodeItem, ImmersionSlot, KidHomeData, SeriesItem } from '../types';

interface Props {
  homeData: KidHomeData;
  onRefresh: () => void;
  onPlayEpisode: (episodeId: number, initialMode?: 'video' | 'audio', slotId?: 'morning' | 'afternoon' | 'bedtime') => void;
  onStartSlotRadio: (slot: ImmersionSlot) => void;
}

const LEVEL_STYLES: Record<number, { label: string; badge: string }> = {
  1: { label: 'Level 1', badge: 'bg-[#E8F9F0] text-[#1D7E4C] border-[#96DFB9]' },
  2: { label: 'Level 2', badge: 'bg-[#EBF6FF] text-[#2268A8] border-[#9ED1FA]' },
  3: { label: 'Level 3', badge: 'bg-[#FFF3E0] text-[#B85712] border-[#FACB8E]' },
  4: { label: 'Level 4', badge: 'bg-[#F3EEFF] text-[#6941C6] border-[#CBB7FA]' },
  5: { label: 'Level 5', badge: 'bg-[#FFF7D6] text-[#9A5B00] border-[#F8D06B]' }
};

function formatSlotBilingual(slot: ImmersionSlot): {
  title: string;
  subtitle: string;
  emptyHint: string;
  audioButton: string;
  videoDoneButton: string;
  videoNextButton: string;
} {
  if (slot.id === 'morning') {
    return {
      title: '晨间唤醒 · Morning Wake-up',
      subtitle: `熟片磨耳朵 · ${slot.subtitle}`,
      emptyHint: '先在「午后精看」看完一集动画，明天早晨就会出现在这里哦！Watch in Afternoon Cinema to unlock tomorrow!',
      audioButton: '开始宾果晨听 · Morning Mix',
      videoDoneButton: '',
      videoNextButton: ''
    };
  }
  if (slot.id === 'bedtime') {
    return {
      title: '睡前熏听 · Bedtime Immersion',
      subtitle: '当天趁热复习 + 长期巩固 · D+0 & D+7 Review',
      emptyHint: '完成今天的「午后精看」，今晚就能解锁趁热纯听复习！Finish Afternoon Cinema to unlock tonight!',
      audioButton: '开启睡前纯听 (15m) · Sleepytime',
      videoDoneButton: '',
      videoNextButton: ''
    };
  }
  return {
    title: '午后精看 · Afternoon Cinema',
    subtitle: '动画精看 + AI 预热小测 · Video + AI Quiz',
    emptyHint: '请先在家长控制台同步片库以开启今日任务。Sync library in Parent Console first.',
    audioButton: '',
    videoDoneButton: '重看今日闯关 · Replay Quest',
    videoNextButton: '开始下一关 · Start Next Quest'
  };
}

function formatReviewTagBilingual(tag: string): string {
  if (tag === 'Memory Boost · D+1') return '记忆强化 · D+1';
  if (tag.startsWith('Retention · ')) return `间隔复习 · ${tag.slice('Retention · '.length)}`;
  if (tag === 'Fresh Review · D+0') return '当天趁热 · D+0';
  if (tag.startsWith('Long-Term · ')) return `长效巩固 · ${tag.slice('Long-Term · '.length)}`;
  if (tag === 'Ear Review') return '熟片磨耳 · Ear';
  if (tag === 'Starter Songs') return '启蒙磨耳 · Starter';
  if (tag === 'Quest · Blind Ear') return '任务 · 盲听复习';
  if (tag === 'Quest · New Episode') return '任务 · 新片精看';
  return tag;
}

export const KidHomeView: React.FC<Props> = ({ homeData, onPlayEpisode, onStartSlotRadio }) => {
  const [selectedLevel, setSelectedLevel] = useState<number | 'all'>('all');
  const [openSeries, setOpenSeries] = useState<SeriesItem | null>(null);
  const [seriesEpisodes, setSeriesEpisodes] = useState<EpisodeItem[]>([]);
  const [loadingSeries, setLoadingSeries] = useState(false);

  const { screenTime, series, immersionPlan } = homeData;
  const unlocked = screenTime.isFreeLibraryUnlocked;

  const availableLevels = Array.from(new Set(series.map((s) => s.level))).sort((a, b) => a - b);
  const filteredSeries = selectedLevel === 'all' ? series : series.filter((s) => s.level === selectedLevel);

  useEffect(() => {
    if (!openSeries) return;
    setLoadingSeries(true);
    apiRequest<{ episodes: EpisodeItem[] }>(`/api/kid/series/${openSeries.id}`)
      .then((res) => setSeriesEpisodes(res.episodes))
      .catch((err) => {
        setSeriesEpisodes([]);
        reportError(err, '加载系列剧集失败');
      })
      .finally(() => setLoadingSeries(false));
  }, [openSeries]);

  const slotCharacter = (id: ImmersionSlot['id']) => {
    if (id === 'morning') return <OrangePupAvatar className="w-12 h-12 shrink-0" withHeadphones />;
    if (id === 'afternoon') return <BluePupAvatar className="w-12 h-12 shrink-0" cheering />;
    return <OrangePupAvatar className="w-12 h-12 shrink-0" withHeadphones sleepy />;
  };

  const slotIcon = (id: ImmersionSlot['id']) => {
    if (id === 'morning') return <Sunrise className="w-4 h-4 text-[#D96B16]" />;
    if (id === 'afternoon') return <Sun className="w-4 h-4 text-[#2778C4]" />;
    return <Moon className="w-4 h-4 text-[#FFD147]" />;
  };

  const slotTheme = (id: ImmersionSlot['id']) => {
    if (id === 'morning') return 'bingo-card text-[#1E3554]';
    if (id === 'afternoon') return 'bg-[#EDF7FF] border-2 border-[#B3DCFA] shadow-[0_6px_0_#CCE7FC] text-[#1E3554]';
    return 'sleepytime-bg border-2 border-[#3C5F96] text-white';
  };

  return (
    <div className="space-y-9 pb-12">
      {/* HERO: Heeler House Scientific Daily Immersion Plan */}
      <section className="rounded-[32px] heeler-card p-5 md:p-7 relative overflow-hidden space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="hidden sm:flex items-center justify-center w-16 h-16 rounded-3xl bg-[#EBF6FF] border-2 border-[#B3DCFA]">
              <BluePupAvatar className="w-14 h-14" cheering={unlocked} />
            </div>
            <div>
              <div className="flex items-center gap-2 text-[#4A9BE8] text-xs font-black tracking-wider mb-1">
                <Sparkles className="w-4 h-4 text-[#F5923E]" />
                布鲁伊科学熏听 · {immersionPlan.preset === 'intensive' ? '高频强化 Intensive' : '艾宾浩斯 Ebbinghaus'} · {homeData.today}
              </div>
              <h2 className="text-2xl md:text-3xl font-black text-[#1E3554]">
                今日英语熏听与闯关
              </h2>
              <p className="text-xs font-bold text-[#526A88] mt-0.5">G&apos;day! Today&apos;s Immersion &amp; Quests</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {unlocked && <KeepyUppyBalloon className="w-8 h-10 hidden md:block" />}

            <div className="px-3.5 py-2 rounded-2xl bg-[#FFF5D6] border-2 border-[#F8D06B] text-[#9A5B00] text-xs font-black flex items-center gap-1.5">
              <Star className="w-4 h-4 fill-[#F7B529] text-[#E09210]" />
              {homeData.totalStars ?? 0} 颗星星 Stars
            </div>

            <div
              className={`px-4 py-2 rounded-2xl border-2 text-xs md:text-sm font-black flex items-center gap-2 ${
                unlocked
                  ? 'bg-[#E8F9F0] border-[#8EDBB3] text-[#1D7E4C]'
                  : 'bg-[#FFF5E4] border-[#F8CFA0] text-[#B85712]'
              }`}
            >
              {unlocked ? (
                <>
                  <Unlock className="w-4 h-4" />
                  自由片库已解锁！Unlocked!
                </>
              ) : (
                <>
                  <Lock className="w-4 h-4" />
                  完成午后闯关解锁片库 ({screenTime.completedQuests}/{screenTime.totalQuests})
                </>
              )}
            </div>
          </div>
        </div>

        {/* Daily Immersion Progress Bar */}
        <div className="rounded-2xl bg-[#F4FAFF] border-2 border-[#D7ECFC] p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-extrabold">
            <span className="text-[#35638E]">
              今日输入进度 Daily Progress: {immersionPlan.totalCompletedMin} / {immersionPlan.totalTargetMin} 分钟 min
            </span>
            <span className="text-[#2778C4]">{immersionPlan.overallProgressPct}%</span>
          </div>
          <div className="w-full h-3.5 rounded-full bg-[#DCEEFD] overflow-hidden p-0.5">
            <div
              style={{ width: `${immersionPlan.overallProgressPct}%` }}
              className="h-full rounded-full bg-gradient-to-r from-[#F5923E] via-[#4A9BE8] to-[#3DB878] transition-all duration-500"
            />
          </div>
        </div>

        {/* Three Character-Themed Time Slots */}
        <div
          className={`grid grid-cols-1 gap-5 ${
            immersionPlan.slots.length === 3 ? 'lg:grid-cols-3' : immersionPlan.slots.length === 2 ? 'lg:grid-cols-2' : ''
          }`}
        >
          {immersionPlan.slots.map((slot) => {
            const isBedtime = slot.id === 'bedtime';
            const slotCopy = formatSlotBilingual(slot);
            const slotMin = Number((slot.completedSec / 60).toFixed(1));
            const slotPct = Math.min(100, Math.round((slot.completedSec / Math.max(1, slot.targetMin * 60)) * 100));

            return (
              <div
                key={slot.id}
                className={`rounded-[26px] p-4 flex flex-col justify-between gap-3.5 ${slotTheme(slot.id)}`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      {slotCharacter(slot.id)}
                      <div>
                        <h3 className={`font-black text-base flex items-center gap-1.5 ${isBedtime ? 'text-white' : 'text-[#1E3554]'}`}>
                          {slotIcon(slot.id)}
                          {slotCopy.title}
                          {slot.isCompleted && (
                            <CheckCircle2 className={`w-4 h-4 ${isBedtime ? 'text-[#5CE09B]' : 'text-[#28A063]'}`} />
                          )}
                        </h3>
                        <p className={`text-[11px] font-semibold ${isBedtime ? 'text-sky-200/80' : 'text-[#526A88]'}`}>
                          {slotCopy.subtitle}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-mono font-black px-2.5 py-1 rounded-xl shrink-0 ${
                        isBedtime ? 'bg-white/15 text-amber-200' : 'bg-white border border-[#D4E6F6] text-[#35638E]'
                      }`}
                    >
                      {slotMin}/{slot.targetMin}m
                    </span>
                  </div>

                  {/* Mini Progress Bar */}
                  <div className={`w-full h-2 rounded-full overflow-hidden ${isBedtime ? 'bg-white/15' : 'bg-white border border-black/5'}`}>
                    <div
                      style={{ width: `${slotPct}%` }}
                      className={`h-full rounded-full ${
                        slot.mode === 'video' ? 'bg-[#4A9BE8]' : isBedtime ? 'bg-[#FFD147]' : 'bg-[#F5923E]'
                      }`}
                    />
                  </div>

                  {/* Slot Episode Cards */}
                  {slot.items.length === 0 ? (
                    <div
                      className={`rounded-2xl p-3.5 text-xs font-semibold leading-relaxed ${
                        isBedtime
                          ? 'bg-white/10 border border-white/15 text-sky-100'
                          : 'bg-white/80 border border-[#E7D8C2] text-[#6D5A44]'
                      }`}
                    >
                      {slotCopy.emptyHint}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {slot.items.map((item) => (
                        <button
                          key={`${slot.id}-${item.episodeId}`}
                          onClick={() => onPlayEpisode(item.episodeId, slot.mode, slot.id)}
                          className={`w-full text-left rounded-2xl p-2.5 border-2 transition flex items-center gap-3 cursor-pointer ${
                            isBedtime
                              ? item.completed
                                ? 'bg-emerald-500/20 border-emerald-400/50'
                                : 'bg-white/10 border-white/15 hover:border-[#FFD147]/70'
                              : item.completed
                                ? 'bg-[#E8F9F0] border-[#8EDBB3]'
                                : 'bg-white border-[#DCEBF7] hover:border-[#4A9BE8]'
                          }`}
                        >
                          <div className="relative w-16 h-11 rounded-xl overflow-hidden shrink-0 bg-[#D7ECFC]">
                            <img
                              src={`/api/media/thumb/${item.episodeId}`}
                              alt={item.title}
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                              {item.completed ? (
                                <CheckCircle2 className="w-4 h-4 text-[#4AE08F]" />
                              ) : slot.mode === 'audio' ? (
                                <Headphones className="w-4 h-4 text-[#FFD147]" />
                              ) : (
                                <Play className="w-4 h-4 text-white fill-white" />
                              )}
                            </div>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                                  isBedtime
                                    ? 'bg-[#FFD147]/20 text-[#FFE184]'
                                    : slot.mode === 'video'
                                      ? 'bg-[#E3F2FD] text-[#2268A8]'
                                      : 'bg-[#FFF0DB] text-[#B85712]'
                                }`}
                              >
                                {formatReviewTagBilingual(item.reviewTag)}
                              </span>
                              {item.hasAiPack && (
                                <span
                                  className={`text-[10px] font-black px-2 py-0.5 rounded-full flex items-center gap-0.5 ${
                                    isBedtime ? 'bg-indigo-400/25 text-indigo-100' : 'bg-[#F3EEFF] text-[#6941C6]'
                                  }`}
                                >
                                  <Sparkles className="w-2.5 h-2.5" /> AI 学习包
                                </span>
                              )}
                              {item.cacheStatus === 'ready' && (
                                <Zap className={`w-3 h-3 ${isBedtime ? 'text-[#6AE6A5]' : 'text-[#28A063]'}`} />
                              )}
                            </div>
                            <div className={`text-xs font-extrabold truncate mt-0.5 ${isBedtime ? 'text-white' : 'text-[#1E3554]'}`}>
                              E{String(item.episodeNum).padStart(2, '0')} · {item.title}
                            </div>
                            <div className={`text-[11px] font-semibold truncate ${isBedtime ? 'text-sky-200/80' : 'text-[#5A7290]'}`}>
                              {item.seriesTitle} · Level {item.seriesLevel}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Slot Action Button */}
                {slot.mode === 'audio' && slot.items.length > 0 && (
                  <button
                    onClick={() => onStartSlotRadio(slot)}
                    className={`w-full py-2.5 rounded-2xl font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer ${
                      isBedtime
                        ? 'bg-[#FFD147] hover:bg-[#FFC420] text-[#183058] border-b-4 border-[#D69B0D]'
                        : 'heeler-btn-orange'
                    }`}
                  >
                    <Headphones className="w-4 h-4" />
                    {slotCopy.audioButton}
                  </button>
                )}

                {slot.mode === 'video' && slot.items.length > 0 && (
                  <button
                    onClick={() => {
                      const nextTarget = slot.items.find((i) => !i.completed) ?? slot.items[0];
                      onPlayEpisode(nextTarget.episodeId, 'video', 'afternoon');
                    }}
                    className="w-full py-2.5 rounded-2xl heeler-btn-blue font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-white" />
                    {slot.items.every((i) => i.completed) ? slotCopy.videoDoneButton : slotCopy.videoNextButton}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* FREE LIBRARY BY LEVEL */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl md:text-2xl font-black text-[#1E3554] flex items-center gap-2.5 flex-wrap">
              自由动画片库 · Backyard Library
              {!unlocked && (
                <span className="inline-flex items-center gap-1 text-xs font-extrabold px-3 py-1 rounded-full bg-[#FFF5E4] border-2 border-[#F8CFA0] text-[#B85712]">
                  <Lock className="w-3.5 h-3.5" /> 完成午后闯关后解锁 · Locked
                </span>
              )}
            </h2>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              onClick={() => setSelectedLevel('all')}
              className={`px-4 py-2 rounded-full text-sm font-extrabold transition cursor-pointer shrink-0 border-2 ${
                selectedLevel === 'all'
                  ? 'bg-[#4A9BE8] border-[#2769A8] text-white shadow-sm'
                  : 'bg-white border-[#CDE6FA] text-[#4B6B8F] hover:border-[#4A9BE8]'
              }`}
            >
              全部级别 All
            </button>
            {availableLevels.map((lv) => (
              <button
                key={lv}
                onClick={() => setSelectedLevel(lv)}
                className={`px-4 py-2 rounded-full text-sm font-extrabold transition cursor-pointer shrink-0 border-2 flex items-center gap-1.5 ${
                  selectedLevel === lv
                    ? 'bg-[#4A9BE8] border-[#2769A8] text-white shadow-sm'
                    : 'bg-white border-[#CDE6FA] text-[#4B6B8F] hover:border-[#4A9BE8]'
                }`}
              >
                <PawBadge className="w-3.5 h-3.5" />
                Level {lv} · {lv}级
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
          {filteredSeries.map((s) => {
            const lvStyle = LEVEL_STYLES[s.level] ?? LEVEL_STYLES[1];
            const watched = s.watched_count ?? 0;
            return (
              <button
                key={s.id}
                onClick={() => setOpenSeries(s)}
                className={`group text-left rounded-[26px] overflow-hidden heeler-card hover:border-[#4A9BE8] transition-all flex flex-col cursor-pointer ${
                  !unlocked ? 'opacity-90' : ''
                }`}
              >
                <div className="relative aspect-video bg-[#DCEEFD] overflow-hidden">
                  <img
                    src={`/api/media/series-cover/${s.id}`}
                    alt={s.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <span
                    className={`absolute top-3 left-3 text-[11px] font-black px-2.5 py-1 rounded-full border-2 flex items-center gap-1 shadow-sm ${lvStyle.badge}`}
                  >
                    <PawBadge className="w-3 h-3" />
                    Level {s.level}
                  </span>
                  {!unlocked && (
                    <div className="absolute inset-0 bg-[#1E3554]/30 backdrop-blur-[1px] flex items-center justify-center">
                      <div className="p-2.5 rounded-full bg-white/95 border-2 border-[#F8CFA0] shadow">
                        <Lock className="w-5 h-5 text-[#D96B16]" />
                      </div>
                    </div>
                  )}
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-2 bg-white">
                  <h3 className="font-black text-base text-[#1E3554] line-clamp-1">{s.title}</h3>
                  <div className="flex items-center justify-between text-xs font-bold text-[#627A96]">
                    <span>共 {s.episode_count} 集 Eps</span>
                    <span className="text-[#2778C4]">
                      已看 {watched}/{s.episode_count}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* SERIES EPISODES DRAWER / MODAL */}
      {openSeries && (
        <div className="fixed inset-0 z-50 bg-[#1E3554]/55 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-6">
          <div className="w-full max-w-3xl max-h-[85vh] rounded-t-[32px] md:rounded-[32px] bg-[#FFFDF8] border-2 border-[#BFE0FA] overflow-hidden flex flex-col shadow-2xl">
            <div className="p-5 border-b-2 border-[#E3F0FB] bg-[#F2F9FF] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <BluePupAvatar className="w-10 h-10" />
                <div>
                  <div className="text-xs font-black text-[#4A9BE8] uppercase">Level {openSeries.level}</div>
                  <h3 className="text-xl font-black text-[#1E3554]">{openSeries.title}</h3>
                </div>
              </div>
              <button
                onClick={() => setOpenSeries(null)}
                className="p-2.5 rounded-xl bg-white hover:bg-[#E8F4FE] border-2 border-[#CDE6FA] text-[#35638E] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!unlocked && (
              <div className="mx-5 mt-4 p-3.5 rounded-2xl bg-[#FFF5E4] border-2 border-[#F8CFA0] text-[#9C470B] text-sm font-bold flex items-center gap-2.5">
                <Lock className="w-4 h-4 shrink-0" />
                <span>请先完成今日「午后精看」闯关即可解锁自由看屏；已看熟的剧集仍可直接开启纯音频磨耳朵！Complete Afternoon Quests to unlock video.</span>
              </div>
            )}

            <div className="p-5 overflow-y-auto space-y-3">
              {loadingSeries ? (
                <div className="text-center py-10 text-[#526A88] font-bold">正在加载剧集... · Loading episodes...</div>
              ) : (
                seriesEpisodes.map((ep) => {
                  const canVideo = (unlocked || ep.isTodayQuest) && !screenTime.isScreenLocked;
                  const canAudio = unlocked || ep.isTodayQuest || ep.in_audio_pool === 1;
                  return (
                    <div
                      key={ep.id}
                      className="rounded-2xl bg-white border-2 border-[#DCEBF7] p-3.5 flex items-center gap-4 shadow-sm"
                    >
                      <img
                        src={`/api/media/thumb/${ep.id}`}
                        alt={ep.title}
                        className="w-24 h-14 rounded-xl object-cover bg-[#DCEEFD] shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-[#1E3554] truncate">
                            E{String(ep.episode_num).padStart(2, '0')} · {ep.title}
                          </span>
                          {ep.watch_count > 0 && (
                            <CheckCircle2 className="w-4 h-4 text-[#28A063] shrink-0" />
                          )}
                          {ep.hasAiPack && (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-[#F3EEFF] text-[#6941C6] shrink-0">
                              AI 学习包
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-[#5A7290] flex items-center gap-2 mt-0.5">
                          {ep.duration_sec > 0 && <span>{formatDuration(ep.duration_sec)}</span>}
                          {ep.hasSubtitles && (
                            <span className="text-[#2778C4] inline-flex items-center gap-0.5">
                              <Subtitles className="w-3 h-3" /> 英文字幕 EN
                            </span>
                          )}
                          {ep.cache_status === 'ready' && <span className="text-[#1D7E4C]">已缓存 Cached</span>}
                          {ep.watch_count > 0 && <span>已看 {ep.watch_count} 次</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          disabled={!canAudio}
                          onClick={() => {
                            setOpenSeries(null);
                            onPlayEpisode(ep.id, 'audio');
                          }}
                          title="纯音频磨耳朵 · Listen in Audio-Only Mode"
                          className="p-2.5 rounded-xl bg-[#FFF3E0] hover:bg-[#FFE4BD] border-2 border-[#FACB8E] disabled:opacity-35 text-[#C26016] cursor-pointer"
                        >
                          <Headphones className="w-5 h-5" />
                        </button>
                        <button
                          disabled={!canVideo}
                          onClick={() => {
                            setOpenSeries(null);
                            onPlayEpisode(ep.id, 'video');
                          }}
                          className={`px-4 py-2.5 rounded-xl font-black text-sm flex items-center gap-1.5 cursor-pointer ${
                            canVideo
                              ? 'heeler-btn-blue'
                              : 'bg-[#E6EEF6] text-[#8DA3BC] border-2 border-[#D4E2F0] cursor-not-allowed'
                          }`}
                        >
                          {canVideo ? <Play className="w-4 h-4 fill-white" /> : <Lock className="w-4 h-4" />}
                          观看 Watch
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

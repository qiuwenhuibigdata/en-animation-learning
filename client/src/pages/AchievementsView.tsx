import React, { useEffect, useState } from 'react';
import { Award, BookOpen, Flame, Headphones, Play, Star, Trash2, Tv, Volume2 } from 'lucide-react';
import { apiRequest, formatDuration, reportError } from '../api';
import { speakEnglish } from '../components/AiStudyModal';
import { BluePupAvatar, KeepyUppyBalloon } from '../components/HeelerMascots';
import type { AchievementsData } from '../types';

interface Props {
  onJumpToSentence: (episodeId: number, startSec: number) => void;
}

export const AchievementsView: React.FC<Props> = ({ onJumpToSentence }) => {
  const [data, setData] = useState<AchievementsData | null>(null);

  const load = () => {
    apiRequest<AchievementsData>('/api/kid/achievements')
      .then(setData)
      .catch((err) => reportError(err, '加载成就墙失败'));
  };

  useEffect(() => {
    load();
  }, []);

  const removeSentence = async (id: number) => {
    try {
      await apiRequest(`/api/kid/sentences/${id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      reportError(err, '删除收藏句失败');
    }
  };

  if (!data) {
    return <div className="py-16 text-center text-[#526A88] font-bold">正在加载成就墙... · Loading Heeler Trophy Board...</div>;
  }

  return (
    <div className="space-y-8 pb-12">
      {/* Header Banner */}
      <div className="rounded-[30px] heeler-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <BluePupAvatar className="w-16 h-16" cheering />
          <div>
            <div className="text-xs font-black tracking-wide text-[#4A9BE8]">布鲁伊贴纸与荣誉墙 · Heeler House Trophy Wall</div>
            <h1 className="text-2xl font-black text-[#1E3554]">我的英语成长之旅 · My English Journey</h1>
          </div>
        </div>
        <KeepyUppyBalloon className="w-9 h-11" />
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="rounded-[26px] bg-[#EBF6FF] border-2 border-[#9ED1FA] p-5 shadow-sm">
          <div className="text-xs text-[#2268A8] font-black">累计总输入 · Total Input</div>
          <div className="text-3xl font-black text-[#1E3554] mt-1">{data.stats.totalInputHours}h</div>
          <div className="text-xs font-bold text-[#4B6B8F] mt-1">看动画 + 磨耳朵总计 · Watch + Listen</div>
        </div>
        <div className="rounded-[26px] bg-[#FFF6DB] border-2 border-[#F8D06B] p-5 shadow-sm">
          <div className="text-xs text-[#9A5B00] font-black flex items-center gap-1">
            <Star className="w-3.5 h-3.5 fill-[#F7B529] text-[#E09210]" /> 奖励星星 · Bonus Stars
          </div>
          <div className="text-3xl font-black text-[#1E3554] mt-1">{data.totalStars ?? 0}</div>
          <div className="text-xs font-bold text-[#8A5A12] mt-1">来自小测与熏听计划 · Quizzes &amp; Plans</div>
        </div>
        <div className="rounded-[26px] bg-[#E8F9F0] border-2 border-[#96DFB9] p-5 shadow-sm">
          <div className="text-xs text-[#1D7E4C] font-black flex items-center gap-1">
            <Tv className="w-3.5 h-3.5" /> 看动画输入 · Video Input
          </div>
          <div className="text-3xl font-black text-[#1E3554] mt-1">{data.stats.totalWatchHours}h</div>
          <div className="text-xs font-bold text-[#2D7550] mt-1">{Math.round(data.stats.totalWatchSec / 60)} 分钟 min</div>
        </div>
        <div className="rounded-[26px] bg-[#FFF3E0] border-2 border-[#FACB8E] p-5 shadow-sm">
          <div className="text-xs text-[#B85712] font-black flex items-center gap-1">
            <Headphones className="w-3.5 h-3.5" /> 磨耳朵输入 · Ear Listening
          </div>
          <div className="text-3xl font-black text-[#1E3554] mt-1">{data.stats.totalAudioHours}h</div>
          <div className="text-xs font-bold text-[#9C5B26] mt-1">{Math.round(data.stats.totalAudioSec / 60)} 分钟 min</div>
        </div>
        <div className="rounded-[26px] bg-[#FFEFE8] border-2 border-[#F8C2AD] p-5 shadow-sm">
          <div className="text-xs text-[#C2532C] font-black flex items-center gap-1">
            <Flame className="w-3.5 h-3.5 fill-[#F47249]" /> 连续打卡 · Daily Streak
          </div>
          <div className="text-3xl font-black text-[#1E3554] mt-1">{data.stats.streakDays}天</div>
          <div className="text-xs font-bold text-[#A64F30] mt-1">坚持天天磨耳朵！Keep going!</div>
        </div>
      </div>

      {/* Input Hours Milestones */}
      <section className="rounded-[30px] heeler-card p-6 space-y-4">
        <h2 className="text-lg font-black text-[#1E3554] flex items-center gap-2">
          <Award className="w-5 h-5 text-[#F5923E]" />
          英语输入里程碑 · English Input Milestones
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          {data.milestones.map((m) => (
            <div
              key={m.hours}
              className={`rounded-2xl p-4 border-2 text-center space-y-2 ${
                m.reached
                  ? 'bg-[#FFF5D6] border-[#F6C851] text-[#8E5300]'
                  : 'bg-[#F4FAFF] border-[#D7ECFC] text-[#526A88]'
              }`}
            >
              <div className="text-2xl font-black">{m.hours}h</div>
              <div className="w-full h-2.5 rounded-full bg-white border border-black/10 overflow-hidden">
                <div
                  style={{ width: `${m.progressPct}%` }}
                  className={`h-full rounded-full ${m.reached ? 'bg-[#F5923E]' : 'bg-[#4A9BE8]'}`}
                />
              </div>
              <div className="text-[11px] font-black">{m.reached ? '已获得贴纸！Won!' : `${m.progressPct}%`}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Saved Sentences Notebook */}
      <section className="rounded-[30px] heeler-card p-6 space-y-4">
        <h2 className="text-lg font-black text-[#1E3554] flex items-center gap-2">
          <Star className="w-5 h-5 text-[#F7B529] fill-[#F7B529]" />
          我收藏的英文好句 · Favorite Lines ({data.savedSentences.length})
        </h2>
        {data.savedSentences.length === 0 ? (
          <p className="text-sm font-semibold text-[#526A88]">
            在播放器字幕列表中点击星星图标，就能把喜欢的好句子收藏到这里！Tap the star icon in the player to collect lines.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.savedSentences.map((s) => (
              <div
                key={s.id}
                className="rounded-2xl bg-[#F7FBFF] border-2 border-[#CDE6FA] p-4 flex items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-base font-extrabold text-[#1E3554] leading-snug">&ldquo;{s.text}&rdquo;</p>
                  <div className="text-xs font-semibold text-[#526A88]">
                    {s.series_title} · E{String(s.episode_num ?? 1).padStart(2, '0')} · {formatDuration(s.start_sec)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => onJumpToSentence(s.episode_id, s.start_sec)}
                    className="p-2 rounded-xl heeler-btn-blue cursor-pointer"
                    title="跳转播放原句 · Jump & Listen"
                  >
                    <Play className="w-4 h-4 fill-white" />
                  </button>
                  <button
                    onClick={() => void removeSentence(s.id)}
                    className="p-2 rounded-xl bg-white border border-[#DCEBF7] hover:bg-[#FFF0F0] text-[#7A92AD] hover:text-[#D94343] cursor-pointer"
                    title="删除收藏 · Remove"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* AI Core Vocabulary Bank */}
      {data.aiWords && data.aiWords.length > 0 && (
        <section className="rounded-[30px] heeler-card p-6 space-y-4">
          <h2 className="text-lg font-black text-[#1E3554] flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#8E6CE6]" />
            AI 核心词库 · AI Word Bank ({data.aiWords.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {data.aiWords.map((w, idx) => (
              <div key={`${w.episodeId}-${w.word}-${idx}`} className="rounded-2xl bg-[#FAF8FF] border-2 border-[#DDD1FB] p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-base font-black text-[#1E3554]">{w.word}</span>
                    {w.phonetic && <span className="text-xs font-mono font-bold text-[#2778C4] ml-2">{w.phonetic}</span>}
                  </div>
                  <button
                    onClick={() => speakEnglish(w.word)}
                    title="朗读发音 · Pronounce"
                    className="p-1.5 rounded-lg bg-[#EBF6FF] text-[#2778C4] cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-xs font-bold text-[#354E6E]">{w.explanationEn}</div>
                <div className="text-[11px] font-semibold text-[#697E99]">
                  {w.explanationZh} · {w.seriesTitle} E{w.episodeNum}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

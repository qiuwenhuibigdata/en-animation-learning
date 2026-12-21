import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Cloud,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap
} from 'lucide-react';
import { apiRequest, formatBytes, reportError } from '../api';
import { ParentPupsBadge } from '../components/HeelerMascots';
import { notifyInfo, notifySuccess } from '../toastStore';
import type { AiStudyPack, ParentDashboardData } from '../types';

interface Props {
  parentAuthenticated: boolean;
  onAuthenticated: () => void;
  onExit: () => void;
}

const INPUT_CLS =
  'w-full rounded-xl bg-[#F6FAFE] border-2 border-[#CDE3F7] px-3 py-2 text-sm font-semibold text-[#1E3554] placeholder-[#89A2BF] focus:outline-none focus:border-[#4A9BE8]';

export const ParentConsoleView: React.FC<Props> = ({ parentAuthenticated, onAuthenticated, onExit }) => {
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [tab, setTab] = useState<'quests' | 'storage' | 'settings'>('quests');
  const [data, setData] = useState<ParentDashboardData | null>(null);
  const [busy, setBusy] = useState(false);

  // Add Quest form
  const [questEpisodeId, setQuestEpisodeId] = useState<string>('');
  const [questType, setQuestType] = useState<'watch_new' | 'blind_listen'>('watch_new');

  // Baidu OAuth form
  const [baiduAppKey, setBaiduAppKey] = useState('');
  const [baiduSecretKey, setBaiduSecretKey] = useState('');
  const [baiduRootPath, setBaiduRootPath] = useState('/英语动画');
  const [baiduCode, setBaiduCode] = useState('');
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseDir, setBrowseDir] = useState('/');
  const [browseFolders, setBrowseFolders] = useState<Array<{ name: string; path: string }>>([]);
  const [browseFileCount, setBrowseFileCount] = useState(0);
  const [browseError, setBrowseError] = useState('');
  const [browseLoading, setBrowseLoading] = useState(false);

  // Settings form
  const [dailyLimit, setDailyLimit] = useState(30);
  const [curfewEnabled, setCurfewEnabled] = useState(false);
  const [curfewStart, setCurfewStart] = useState('21:30');
  const [curfewEnd, setCurfewEnd] = useState('07:00');
  const [defaultSubMode, setDefaultSubMode] = useState<'hidden' | 'en'>('hidden');
  const [autoQuest, setAutoQuest] = useState(true);
  const [requireFamilyPass, setRequireFamilyPass] = useState(false);
  const [newFamilyPass, setNewFamilyPass] = useState('');
  const [newParentPin, setNewParentPin] = useState('');
  const [cacheMaxGb, setCacheMaxGb] = useState(20);
  const [whisperBaseUrl, setWhisperBaseUrl] = useState('');
  const [whisperApiKey, setWhisperApiKey] = useState('');
  const [whisperModel, setWhisperModel] = useState('whisper-large-v3');

  // LLM & Scientific Immersion settings
  const [llmBaseUrl, setLlmBaseUrl] = useState('');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [llmModel, setLlmModel] = useState('deepseek-chat');
  const [immersionPreset, setImmersionPreset] = useState<'standard' | 'intensive'>('standard');
  const [morningEnabled, setMorningEnabled] = useState(true);
  const [morningMin, setMorningMin] = useState(10);
  const [afternoonEnabled, setAfternoonEnabled] = useState(true);
  const [afternoonMin, setAfternoonMin] = useState(15);
  const [bedtimeEnabled, setBedtimeEnabled] = useState(true);
  const [bedtimeMin, setBedtimeMin] = useState(15);
  const [fallbackSeriesId, setFallbackSeriesId] = useState('');

  // AI Pack generation / preview state
  const [autoTranscribeForAi, setAutoTranscribeForAi] = useState(false);
  const [generatingPackEpId, setGeneratingPackEpId] = useState<number | null>(null);
  const [previewPack, setPreviewPack] = useState<{ episodeId: number; title: string; pack: AiStudyPack } | null>(null);

  // Episode list search, pagination & delete state
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [episodePage, setEpisodePage] = useState(1);
  const [episodePageSize, setEpisodePageSize] = useState(10);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const filteredEpisodes = useMemo(() => {
    const all = data?.episodes ?? [];
    const tokens = episodeSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return all;
    return all.filter((ep) => {
      const haystack = `[l${ep.series_level ?? ''}] ${ep.series_title || ''} e${String(ep.episode_num).padStart(2, '0')} ${ep.title}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [data?.episodes, episodeSearch]);

  const totalEpisodePages = Math.max(1, Math.ceil(filteredEpisodes.length / episodePageSize));
  const safeEpisodePage = Math.min(episodePage, totalEpisodePages);
  const pagedEpisodes = useMemo(() => {
    const start = (safeEpisodePage - 1) * episodePageSize;
    return filteredEpisodes.slice(start, start + episodePageSize);
  }, [filteredEpisodes, safeEpisodePage, episodePageSize]);

  const handleEpisodeDelete = async (
    key: string,
    confirmMsg: string,
    action: () => Promise<void>
  ) => {
    if (deletingKey || !window.confirm(confirmMsg)) return;
    setDeletingKey(key);
    try {
      await action();
    } catch (err) {
      reportError(err, '删除失败');
    } finally {
      setDeletingKey(null);
    }
  };

  const browseBaiduDir = async (dir: string) => {
    setBrowseLoading(true);
    setBrowseError('');
    try {
      const res = await apiRequest<{ dir: string; folders: Array<{ name: string; path: string }>; fileCount: number }>(
        `/api/parent/baidu/browse?dir=${encodeURIComponent(dir)}`
      );
      setBrowseDir(res.dir);
      setBrowseFolders(res.folders);
      setBrowseFileCount(res.fileCount);
    } catch (err) {
      setBrowseDir(dir);
      setBrowseFolders([]);
      setBrowseFileCount(0);
      setBrowseError(err instanceof Error ? err.message : '读取目录失败');
    } finally {
      setBrowseLoading(false);
    }
  };

  const loadDashboard = async () => {
    try {
      const res = await apiRequest<ParentDashboardData>('/api/parent/dashboard');
      setData(res);
      setBaiduAppKey(res.baidu.appKey);
      setBaiduRootPath(res.baidu.rootPath);
      setDailyLimit(res.settings.daily_screen_limit_min);
      setCurfewEnabled(res.settings.curfew_enabled);
      setCurfewStart(res.settings.curfew_start);
      setCurfewEnd(res.settings.curfew_end);
      setDefaultSubMode(res.settings.default_subtitle_mode);
      setAutoQuest(res.settings.auto_quest_enabled);
      setRequireFamilyPass(res.settings.require_family_password);
      setCacheMaxGb(res.settings.cache_max_gb);
      setWhisperBaseUrl(res.settings.whisper_api_base_url);
      setWhisperModel(res.settings.whisper_model);
      setLlmBaseUrl(res.llm.baseUrl);
      setLlmModel(res.llm.model);
      setImmersionPreset(res.immersion.preset);
      setMorningEnabled(res.immersion.morningEnabled);
      setMorningMin(res.immersion.morningMin);
      setAfternoonEnabled(res.immersion.afternoonEnabled);
      setAfternoonMin(res.immersion.afternoonMin);
      setBedtimeEnabled(res.immersion.bedtimeEnabled);
      setBedtimeMin(res.immersion.bedtimeMin);
      setFallbackSeriesId(res.immersion.fallbackSeriesId);
      const hasSelectedEp = res.episodes.some((ep) => String(ep.id) === questEpisodeId);
      if ((!questEpisodeId || !hasSelectedEp) && res.episodes.length > 0) {
        setQuestEpisodeId(String(res.episodes[0].id));
      } else if (res.episodes.length === 0) {
        setQuestEpisodeId('');
      }
    } catch (err) {
      reportError(err, '加载后台数据失败');
    }
  };

  useEffect(() => {
    if (parentAuthenticated) {
      void loadDashboard();
    }
  }, [parentAuthenticated]);

  const submitPin = async (value: string) => {
    setPinError('');
    try {
      await apiRequest('/api/auth/parent-login', {
        method: 'POST',
        silent: true,
        body: JSON.stringify({ pin: value })
      });
      setPin('');
      onAuthenticated();
    } catch (err) {
      setPin('');
      setPinError(err instanceof Error ? err.message : 'PIN 码错误');
    }
  };

  const handlePinDigit = (d: string) => {
    if (pin.length >= 6) return;
    const next = pin + d;
    setPin(next);
    if (next.length === 6) {
      void submitPin(next);
    }
  };

  if (!parentAuthenticated) {
    return (
      <div className="min-h-screen heeler-bg flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-[32px] heeler-card p-7 space-y-6">
          <div className="flex items-center justify-between">
            <button onClick={onExit} className="text-[#4B6B8F] hover:text-[#1E3554] font-bold flex items-center gap-1 text-sm cursor-pointer">
              <ArrowLeft className="w-4 h-4" /> 返回儿童端
            </button>
            <ShieldCheck className="w-5 h-5 text-[#4A9BE8]" />
          </div>

          <div className="text-center space-y-2 flex flex-col items-center">
            <ParentPupsBadge className="w-24 h-16" />
            <h1 className="text-xl font-black text-[#1E3554]">爸爸妈妈控制台</h1>
            <p className="text-xs font-semibold text-[#526A88]">请输入 6 位家长 PIN 码（初始默认 886699）</p>
          </div>

          <div className="flex justify-center gap-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className={`w-10 h-12 rounded-xl border-2 flex items-center justify-center text-xl font-black ${
                  pin.length > i
                    ? 'border-[#4A9BE8] bg-[#EBF6FF] text-[#1E3554]'
                    : 'border-[#D7ECFC] bg-[#F6FAFE] text-[#8AA4C0]'
                }`}
              >
                {pin.length > i ? '•' : ''}
              </div>
            ))}
          </div>

          {pinError && <p className="text-center text-xs text-[#D94343] font-extrabold">{pinError}</p>}

          <div className="grid grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '清空', '0', '退格'].map((k) => (
              <button
                key={k}
                onClick={() => {
                  if (k === '清空') setPin('');
                  else if (k === '退格') setPin((p) => p.slice(0, -1));
                  else handlePinDigit(k);
                }}
                className="h-14 rounded-2xl bg-[#F2F8FE] hover:bg-[#E2F1FD] border-2 border-[#CDE6FA] active:scale-95 text-[#1E3554] font-black text-lg cursor-pointer transition"
              >
                {k}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen heeler-bg flex flex-col items-center justify-center gap-3 text-[#526A88] font-bold">
        <ParentPupsBadge className="w-20 h-14" />
        <span>加载家长控制台...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen heeler-bg text-[#1E3554] pb-16">
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b-2 border-[#CDE6FA] px-4 py-3 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={onExit}
              className="p-2 rounded-xl bg-[#EFF7FF] hover:bg-[#DCEEFD] border-2 border-[#CDE6FA] text-[#35638E] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <ParentPupsBadge className="w-12 h-8 hidden sm:block" />
            <div>
              <h1 className="font-black text-base md:text-lg text-[#1E3554]">爸爸妈妈远程管理台</h1>
              <div className="text-[11px] font-bold text-[#526A88]">
                数据源：{data.settings.storage_mode === 'baidu' ? '百度网盘开放平台' : '本地演示目录'}
              </div>
            </div>
          </div>

          <button
            onClick={async () => {
              try {
                await apiRequest('/api/auth/parent-logout', { method: 'POST' });
                onExit();
              } catch (err) {
                reportError(err, '退出失败');
              }
            }}
            className="px-3.5 py-2 rounded-xl bg-[#FFF5E4] hover:bg-[#FDE6C4] border-2 border-[#F8CFA0] text-xs font-extrabold text-[#9C470B] flex items-center gap-1 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" /> 锁定退出
          </button>
        </div>

        <div className="max-w-5xl mx-auto flex gap-2 mt-3 overflow-x-auto">
          {[
            { id: 'quests', label: '今日任务与统计' },
            { id: 'storage', label: '网盘片库与缓存' },
            { id: 'settings', label: '护眼规则与 AI 设置' }
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id as typeof tab)}
              className={`px-4 py-2 rounded-xl text-sm font-extrabold shrink-0 cursor-pointer border-2 ${
                tab === item.id
                  ? 'bg-[#4A9BE8] border-[#2769A8] text-white shadow-sm'
                  : 'bg-white border-[#CDE6FA] text-[#4B6B8F] hover:border-[#4A9BE8]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 md:p-6 space-y-6">
        {/* TAB 1: QUESTS & ANALYTICS */}
        {tab === 'quests' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
              <div className="rounded-3xl bg-white border-2 border-[#B3DCFA] p-4 shadow-sm">
                <div className="text-xs font-bold text-[#526A88]">今日已看屏</div>
                <div className="text-2xl font-black text-[#2778C4] mt-1">
                  {Math.round(data.screenTime.usedScreenSec / 60)}m / {Math.round(data.screenTime.limitSec / 60)}m
                </div>
              </div>
              <div className="rounded-3xl bg-[#FFF9F0] border-2 border-[#F8CFA0] p-4 shadow-sm">
                <div className="text-xs font-bold text-[#9C470B]">今日磨耳朵</div>
                <div className="text-2xl font-black text-[#D96B16] mt-1">
                  {Math.round(data.screenTime.usedAudioSec / 60)}m
                </div>
              </div>
              <div className="rounded-3xl bg-[#E8F9F0] border-2 border-[#96DFB9] p-4 shadow-sm">
                <div className="text-xs font-bold text-[#1D7E4C]">今日闯关进度</div>
                <div className="text-2xl font-black text-[#18683E] mt-1">
                  {data.screenTime.completedQuests} / {data.screenTime.totalQuests}
                </div>
              </div>
              <div className="rounded-3xl bg-white border-2 border-[#CDE6FA] p-4 flex flex-col justify-between shadow-sm">
                <div className="text-xs font-bold text-[#526A88]">临时奖励时长</div>
                <button
                  onClick={async () => {
                    try {
                      await apiRequest('/api/parent/quests/bonus-time', {
                        method: 'POST',
                        body: JSON.stringify({ minutes: 15 })
                      });
                      notifySuccess('已为今日增加 15 分钟屏幕观影奖励！');
                      void loadDashboard();
                    } catch (err) {
                      reportError(err, '增加奖励时长失败');
                    }
                  }}
                  className="mt-1 py-2 rounded-xl heeler-btn-green text-xs font-black cursor-pointer"
                >
                  +15 分钟奖励
                </button>
              </div>
            </div>

            {/* Quest Editor */}
            <section className="rounded-[28px] heeler-card p-5 space-y-4">
              <h2 className="font-black text-base text-[#1E3554]">今日必做闯关任务（全部完成后解锁自由片库）</h2>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <select
                  value={questEpisodeId}
                  onChange={(e) => setQuestEpisodeId(e.target.value)}
                  className="flex-1 rounded-xl bg-[#F6FAFE] border-2 border-[#CDE3F7] px-3 py-2.5 text-sm font-semibold text-[#1E3554]"
                >
                  {data.episodes.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      [L{ep.series_level}] {ep.series_title} - E{String(ep.episode_num).padStart(2, '0')} {ep.title}
                    </option>
                  ))}
                </select>
                <select
                  value={questType}
                  onChange={(e) => setQuestType(e.target.value as 'watch_new' | 'blind_listen')}
                  className="rounded-xl bg-[#F6FAFE] border-2 border-[#CDE3F7] px-3 py-2.5 text-sm font-semibold text-[#1E3554]"
                >
                  <option value="watch_new">新片精看</option>
                  <option value="blind_listen">熟片盲听</option>
                </select>
                <button
                  onClick={async () => {
                    if (!questEpisodeId) return;
                    try {
                      await apiRequest('/api/parent/quests', {
                        method: 'POST',
                        body: JSON.stringify({ episodeId: Number(questEpisodeId), taskType: questType })
                      });
                      notifySuccess('已加入今日任务，并自动加入高优预缓存队列');
                      void loadDashboard();
                    } catch (err) {
                      reportError(err, '添加任务失败');
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl heeler-btn-blue font-black text-sm flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> 添加任务
                </button>
              </div>

              <div className="space-y-2">
                {data.quests.map((q) => (
                  <div
                    key={q.id}
                    className="rounded-2xl bg-[#F6FAFE] border-2 border-[#DCEBF7] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-[#1E3554] truncate">
                        [{q.task_type === 'blind_listen' ? '盲听复习' : '精看新片'}] {q.series_title} · E{String(q.episode_num).padStart(2, '0')} {q.episode_title}
                      </div>
                      <div className="text-xs font-semibold text-[#526A88]">
                        状态：{q.completed ? '✅ 已通关' : '⏳ 待完成'} · 缓存：{q.cache_status}
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        try {
                          await apiRequest(`/api/parent/quests/${q.id}`, { method: 'DELETE' });
                          notifySuccess('已移除该任务');
                          void loadDashboard();
                        } catch (err) {
                          reportError(err, '移除任务失败');
                        }
                      }}
                      className="p-2 rounded-xl bg-white border border-[#DCEBF7] hover:bg-[#FFF0F0] text-[#7A92AD] hover:text-[#D94343] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* 7-day Input Chart */}
            <section className="rounded-[28px] heeler-card p-5 space-y-3">
              <h2 className="font-black text-base text-[#1E3554]">近 7 天英语视听输入（分钟）</h2>
              <div className="grid grid-cols-7 gap-2 items-end h-36 pt-4">
                {data.recentLogs.length === 0 ? (
                  <div className="col-span-7 text-center text-xs font-semibold text-[#7A92AD]">暂无学习记录</div>
                ) : (
                  data.recentLogs.map((l) => {
                    const watchMin = Math.round(l.screen_seconds / 60);
                    const audioMin = Math.round(l.audio_seconds / 60);
                    const total = watchMin + audioMin;
                    const h = Math.min(100, Math.max(8, total * 2));
                    return (
                      <div key={l.log_date} className="flex flex-col items-center gap-1.5">
                        <div className="text-[10px] font-bold text-[#526A88]">{total}m</div>
                        <div className="w-full max-w-[36px] bg-[#EAF3FC] rounded-t-lg overflow-hidden flex flex-col justify-end" style={{ height: `${h}px` }}>
                          <div className="bg-[#F5923E] w-full" style={{ height: `${total ? (audioMin / total) * 100 : 0}%` }} />
                          <div className="bg-[#4A9BE8] w-full" style={{ height: `${total ? (watchMin / total) * 100 : 0}%` }} />
                        </div>
                        <div className="text-[10px] font-bold text-[#6D85A2]">{l.log_date.slice(5)}</div>
                      </div>
                    );
                  })
                )}
              </div>
              <div className="flex gap-4 text-xs font-bold text-[#526A88]">
                <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#4A9BE8] inline-block" /> 看动画屏幕时长</span>
                <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#F5923E] inline-block" /> 纯音频磨耳朵时长</span>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: BAIDU NETDISK & CACHE */}
        {tab === 'storage' && (
          <div className="space-y-6">
            {/* Storage Mode Switch & Baidu OAuth */}
            <section className="rounded-[28px] heeler-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-black text-base text-[#1E3554] flex items-center gap-2">
                  <Cloud className="w-5 h-5 text-[#4A9BE8]" />
                  数据源与百度网盘开放平台接入
                </h2>
                <div className="flex rounded-xl bg-[#EFF7FF] border-2 border-[#CFE7FB] p-1">
                  {(['local', 'baidu'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={async () => {
                        try {
                          await apiRequest('/api/parent/settings', {
                            method: 'PUT',
                            body: JSON.stringify({ storage_mode: m })
                          });
                          notifySuccess(`已切换为 ${m === 'baidu' ? '百度网盘模式' : '本地目录模式'}`);
                          void loadDashboard();
                        } catch (err) {
                          reportError(err, '切换数据源失败');
                        }
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                        data.settings.storage_mode === m ? 'bg-[#4A9BE8] text-white' : 'text-[#4B6B8F]'
                      }`}
                    >
                      {m === 'local' ? '本地目录 (测试/局域网)' : '百度网盘开放平台'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">百度开放平台 AppKey</label>
                  <input
                    value={baiduAppKey}
                    onChange={(e) => setBaiduAppKey(e.target.value)}
                    placeholder="填写 pan.baidu.com/union 应用 AppKey"
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">SecretKey（留空则保持原配置）</label>
                  <input
                    type="password"
                    value={baiduSecretKey}
                    onChange={(e) => setBaiduSecretKey(e.target.value)}
                    placeholder="填写 SecretKey"
                    className={INPUT_CLS}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">网盘动画根目录（按 Level 1 / Level 2 建子文件夹）</label>
                  <div className="flex gap-2">
                    <input
                      value={baiduRootPath}
                      onChange={(e) => setBaiduRootPath(e.target.value)}
                      placeholder="/英语动画"
                      className={`flex-1 ${INPUT_CLS}`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextOpen = !browseOpen;
                        setBrowseOpen(nextOpen);
                        if (nextOpen && data.baidu.connected) {
                          void browseBaiduDir(baiduRootPath || '/');
                        }
                      }}
                      className="px-3 py-2 rounded-xl bg-[#FFF5E4] hover:bg-[#FDE6C4] border-2 border-[#F8CFA0] text-[#9C470B] text-xs font-extrabold flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      浏览网盘目录
                    </button>
                  </div>
                  <p className="text-[11px] font-semibold text-[#6D85A2] mt-1">
                    提示：个人应用若无全盘权限，请将动画放入网盘「我的应用数据/&lt;应用名&gt;」（即路径 <code className="text-[#2778C4]">/apps/应用名</code>）。
                  </p>
                </div>
                <div className="flex items-start md:items-end gap-2 pt-1 md:pt-0">
                  <button
                    onClick={async () => {
                      try {
                        await apiRequest('/api/parent/settings', {
                          method: 'PUT',
                          body: JSON.stringify({
                            baidu_app_key: baiduAppKey,
                            baidu_secret_key: baiduSecretKey || undefined,
                            baidu_root_path: baiduRootPath
                          })
                        });
                        notifySuccess('百度网盘应用凭据与根目录已保存');
                        void loadDashboard();
                      } catch (err) {
                        reportError(err, '保存凭据失败');
                      }
                    }}
                    className="px-4 py-2 rounded-xl heeler-btn-blue font-extrabold text-sm cursor-pointer"
                  >
                    保存凭据
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        const res = await apiRequest<{ url: string }>('/api/parent/baidu/auth-url');
                        window.open(res.url, '_blank', 'noopener,noreferrer');
                      } catch (err) {
                        reportError(err, '请先保存 AppKey');
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-[#EBF6FF] border-2 border-[#9ED1FA] text-[#2268A8] font-extrabold text-sm flex items-center gap-1 cursor-pointer"
                  >
                    去百度授权 <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {browseOpen && (
                <div className="rounded-2xl bg-[#F4FAFF] border-2 border-[#BFE0FA] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-mono font-bold text-[#2268A8] truncate">
                      当前浏览：{browseDir}（含 {browseFileCount} 个文件）
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void browseBaiduDir('/')}
                        className="px-2.5 py-1 rounded-lg bg-white border border-[#CDE3F7] text-xs font-bold text-[#35638E] cursor-pointer"
                      >
                        根目录 /
                      </button>
                      <button
                        type="button"
                        onClick={() => void browseBaiduDir('/apps')}
                        className="px-2.5 py-1 rounded-lg bg-[#FFF5E4] border border-[#F8CFA0] text-xs font-bold text-[#B85712] cursor-pointer"
                      >
                        应用目录 /apps
                      </button>
                      {browseDir !== '/' && (
                        <button
                          type="button"
                          onClick={() => {
                            const parent = browseDir.slice(0, browseDir.lastIndexOf('/')) || '/';
                            void browseBaiduDir(parent);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white border border-[#CDE3F7] text-xs font-bold text-[#35638E] cursor-pointer"
                        >
                          ↑ 上一级
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            setBaiduRootPath(browseDir);
                            await apiRequest('/api/parent/settings', {
                              method: 'PUT',
                              body: JSON.stringify({ baidu_root_path: browseDir })
                            });
                            setBrowseOpen(false);
                            notifySuccess(`已选定并保存网盘根目录：${browseDir}`);
                            void loadDashboard();
                          } catch (err) {
                            reportError(err, '保存根目录失败');
                          }
                        }}
                        className="px-3 py-1 rounded-lg heeler-btn-green text-xs font-black cursor-pointer"
                      >
                        选中此目录作为根目录
                      </button>
                    </div>
                  </div>

                  {browseLoading ? (
                    <div className="text-xs font-semibold text-[#526A88]">正在读取网盘文件夹...</div>
                  ) : browseError ? (
                    <div className="text-xs font-semibold text-[#A82A2A] bg-[#FFF0F0] border border-[#F5B7B7] rounded-xl p-2.5">
                      {browseError}
                    </div>
                  ) : browseFolders.length === 0 ? (
                    <div className="text-xs font-semibold text-[#6D85A2]">该目录下暂无子文件夹</div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {browseFolders.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => void browseBaiduDir(f.path)}
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#EBF6FF] border-2 border-[#CDE3F7] text-xs font-bold text-[#1E3554] flex items-center gap-1.5 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-[#F5923E]" />
                          {f.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* OOB Code Paste */}
              <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t-2 border-[#EDF5FC]">
                <input
                  value={baiduCode}
                  onChange={(e) => setBaiduCode(e.target.value)}
                  placeholder="免域名 oob 模式：粘贴百度页面显示的授权码 code"
                  className={`flex-1 ${INPUT_CLS}`}
                />
                <button
                  onClick={async () => {
                    try {
                      await apiRequest('/api/parent/baidu/exchange-code', {
                        method: 'POST',
                        body: JSON.stringify({ code: baiduCode })
                      });
                      setBaiduCode('');
                      notifySuccess('百度网盘绑定成功！令牌将自动续期保活');
                      void loadDashboard();
                    } catch (err) {
                      reportError(err, '换取 Token 失败');
                    }
                  }}
                  className="px-4 py-2 rounded-xl heeler-btn-green font-black text-sm cursor-pointer"
                >
                  提交授权码绑定
                </button>
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await apiRequest<{
                        result: {
                          seriesCount: number;
                          episodeCount: number;
                          removedSeriesCount?: number;
                          removedEpisodeCount?: number;
                        };
                      }>(
                        '/api/parent/storage/sync',
                        { method: 'POST', body: JSON.stringify({ mode: data.settings.storage_mode }) }
                      );
                      const removedSeries = res.result.removedSeriesCount ?? 0;
                      const removedEpisodes = res.result.removedEpisodeCount ?? 0;
                      const cleanupNote =
                        removedSeries > 0 || removedEpisodes > 0
                          ? `（已清理失效 ${removedSeries} 个目录 / ${removedEpisodes} 集）`
                          : '';
                      notifySuccess(`目录同步完成：${res.result.seriesCount} 部系列，${res.result.episodeCount} 集${cleanupNote}`);
                      void loadDashboard();
                    } catch (err) {
                      reportError(err, '同步失败');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-4 py-2 rounded-xl heeler-btn-blue font-black text-sm flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
                  立即同步片库
                </button>
              </div>
              <div className="text-xs font-bold text-[#526A88]">
                网盘授权状态：{data.baidu.connected ? '🟢 已连接（自动刷新 Token）' : '⚪ 未绑定（当前可使用本地模式测试）'}
              </div>
            </section>

            {/* Cache Status */}
            <section className="rounded-[28px] heeler-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-black text-base text-[#1E3554] flex items-center gap-2">
                  <HardDrive className="w-5 h-5 text-[#3DB878]" />
                  云服务器热缓存与转封装队列
                </h2>
                <span className="text-xs font-bold text-[#526A88]">
                  已用 {formatBytes(data.cache.totalCacheBytes)} / 配额 {data.settings.cache_max_gb} GB
                  （视频 {formatBytes(data.cache.videoCacheBytes)} · 纯音频 {formatBytes(data.cache.audioCacheBytes)}）
                </span>
              </div>

              <div className="space-y-2.5">
                {data.series.map((s) => (
                  <div key={s.id} className="rounded-2xl bg-[#F6FAFE] border-2 border-[#DCEBF7] p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-extrabold text-sm text-[#1E3554]">
                        {s.title} <span className="text-xs text-[#2778C4] ml-1">({s.episode_count} 集)</span>
                      </div>
                      <div className="text-xs font-semibold text-[#6D85A2]">{s.dir_path}</div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={s.level}
                        onChange={async (e) => {
                          try {
                            await apiRequest(`/api/parent/series/${s.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ level: Number(e.target.value) })
                            });
                            notifySuccess(`已更新《${s.title}》分级`);
                            void loadDashboard();
                          } catch (err) {
                            reportError(err, '更新分级失败');
                          }
                        }}
                        className="rounded-lg bg-white border-2 border-[#CDE3F7] px-2 py-1.5 text-xs font-bold text-[#1E3554]"
                      >
                        {[1, 2, 3, 4, 5].map((lv) => (
                          <option key={lv} value={lv}>Level {lv}</option>
                        ))}
                      </select>

                      <button
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/parent/series/${s.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ is_primary_quest: s.is_primary_quest !== 1 })
                            });
                            notifySuccess(s.is_primary_quest ? '已取消主线追剧' : `已将《${s.title}》设为每日自动追剧主线`);
                            void loadDashboard();
                          } catch (err) {
                            reportError(err, '设置主线失败');
                          }
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer border-2 ${
                          s.is_primary_quest
                            ? 'bg-[#FFF5D6] border-[#F6C851] text-[#9A5B00]'
                            : 'bg-white border-[#DCEBF7] text-[#4B6B8F]'
                        }`}
                      >
                        {s.is_primary_quest ? '★ 主线追剧' : '设为主线'}
                      </button>

                      <button
                        onClick={async () => {
                          try {
                            await apiRequest('/api/parent/cache/enqueue', {
                              method: 'POST',
                              body: JSON.stringify({ seriesId: s.id })
                            });
                            notifySuccess(`已将《${s.title}》全部剧集加入预缓存与英语音轨转封装队列`);
                            void loadDashboard();
                          } catch (err) {
                            reportError(err, '加入预缓存失败');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#E8F9F0] border-2 border-[#96DFB9] text-[#1D7E4C] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                      >
                        <Zap className="w-3.5 h-3.5" /> 整季预缓存
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Episode-level AI Subtitle, AI Study Pack & Cache controls */}
            <section className="rounded-[28px] heeler-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-black text-base text-[#1E3554]">单集缓存、AI 字幕与 AI 学习包（按需手动生成）</h2>
                <label className="flex items-center gap-1.5 text-xs font-bold text-[#35638E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoTranscribeForAi}
                    onChange={(e) => setAutoTranscribeForAi(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#4A9BE8]"
                  />
                  无字幕时自动先调 Whisper 转写
                </label>
              </div>

              {/* Search & Page Size Toolbar */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-[#6D85A2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={episodeSearch}
                    onChange={(e) => {
                      setEpisodeSearch(e.target.value);
                      setEpisodePage(1);
                    }}
                    placeholder="搜索剧集或系列标题，如 Bluey / Markets / E20..."
                    className="w-full rounded-xl bg-[#F6FAFE] border-2 border-[#CDE3F7] pl-9 pr-8 py-1.5 text-xs font-semibold text-[#1E3554] placeholder-[#89A2BF] focus:outline-none focus:border-[#4A9BE8]"
                  />
                  {episodeSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setEpisodeSearch('');
                        setEpisodePage(1);
                      }}
                      title="清空搜索"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6D85A2] hover:text-[#1E3554] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <span className="px-2.5 py-1 rounded-full bg-[#EBF6FF] border border-[#B3DCFA] text-[11px] font-extrabold text-[#2268A8]">
                  {episodeSearch.trim()
                    ? `匹配 ${filteredEpisodes.length} / ${data.episodes.length} 集`
                    : `共 ${data.episodes.length} 集`}
                </span>

                <select
                  value={episodePageSize}
                  onChange={(e) => {
                    setEpisodePageSize(Number(e.target.value));
                    setEpisodePage(1);
                  }}
                  aria-label="每页显示条数"
                  className="rounded-xl bg-[#F6FAFE] border-2 border-[#CDE3F7] px-2.5 py-1.5 text-xs font-bold text-[#1E3554]"
                >
                  <option value={10}>10 条/页</option>
                  <option value={20}>20 条/页</option>
                  <option value={50}>50 条/页</option>
                </select>
              </div>

              {filteredEpisodes.length === 0 ? (
                <div className="rounded-2xl bg-[#F6FAFE] border-2 border-dashed border-[#CDE3F7] p-6 text-center text-xs font-bold text-[#6D85A2]">
                  {episodeSearch.trim() ? `未找到匹配「${episodeSearch.trim()}」的剧集` : '暂无已同步剧集，请先完成目录同步'}
                </div>
              ) : (
                <div className="space-y-2">
                  {pagedEpisodes.map((ep) => {
                    const showDeleteCache = Boolean(ep.hasCachedCache || (ep.cache_status && ep.cache_status !== 'none'));
                    const cacheDeleteKey = `cache-${ep.id}`;
                    const subDeleteKey = `sub-${ep.id}`;
                    const packDeleteKey = `pack-${ep.id}`;
                    return (
                      <div key={ep.id} className="rounded-2xl bg-[#F6FAFE] border-2 border-[#DCEBF7] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-extrabold text-[#1E3554]">
                            [L{ep.series_level}] {ep.series_title} · E{String(ep.episode_num).padStart(2, '0')} {ep.title}
                          </span>
                          <div className="text-[#526A88] font-semibold mt-0.5 flex flex-wrap items-center gap-2">
                            <span>缓存：{ep.cache_status}</span>
                            <span>·</span>
                            <span>字幕：{ep.hasSubtitles ? (ep.hasCachedSubtitle ? '已有本地字幕' : '已有外挂字幕') : '无软字幕'}</span>
                            {ep.hasAiPack && (
                              <span className="text-[#1D7E4C] font-extrabold">
                                · AI 学习包已就绪 ({ep.aiPackWordCount ?? 0}词 / {ep.aiPackQuizCount ?? 0}题)
                              </span>
                            )}
                            {ep.cache_error && <span className="text-[#C94444]">· 错误: {ep.cache_error}</span>}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            onClick={async () => {
                              try {
                                await apiRequest('/api/parent/cache/enqueue', {
                                  method: 'POST',
                                  body: JSON.stringify({ episodeId: ep.id, forceRecache: ep.cache_status === 'failed' })
                                });
                                notifySuccess('已加入预缓存队列');
                                void loadDashboard();
                              } catch (err) {
                                reportError(err, '加入缓存队列失败');
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-[#CDE3F7] hover:bg-[#EBF6FF] text-[#35638E] font-extrabold cursor-pointer"
                          >
                            缓存/转封装
                          </button>
                          {showDeleteCache && (
                            <button
                              disabled={ep.cache_status === 'processing' || deletingKey === cacheDeleteKey}
                              onClick={() =>
                                void handleEpisodeDelete(
                                  cacheDeleteKey,
                                  `确定删除《${ep.title}》的本地音视频与封面缓存吗？（保留字幕和 AI 学习包）`,
                                  async () => {
                                    const res = await apiRequest<{ freedBytes: number }>(`/api/parent/episodes/${ep.id}/cache`, {
                                      method: 'DELETE'
                                    });
                                    notifySuccess(`已清理《${ep.title}》缓存，释放 ${formatBytes(res.freedBytes)}`);
                                    void loadDashboard();
                                  }
                                )
                              }
                              className="px-2 py-1.5 rounded-lg bg-[#FFF0F0] hover:bg-[#FFE0E0] border border-[#F5B7B7] text-[#B83232] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" /> 删缓存
                            </button>
                          )}
                          <button
                            onClick={async () => {
                              notifyInfo('正在调用 AI 语音识别生成英文时间轴字幕...');
                              try {
                                const res = await apiRequest<{ cueCount: number }>(`/api/parent/episodes/${ep.id}/ai-subtitle`, {
                                  method: 'POST'
                                });
                                notifySuccess(`AI 英文字幕生成成功，共 ${res.cueCount} 句台词！`);
                                void loadDashboard();
                              } catch (err) {
                                reportError(err, 'AI 生成字幕失败');
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#EBF6FF] border border-[#9ED1FA] hover:bg-[#D5ECFD] text-[#2268A8] font-extrabold flex items-center gap-1 cursor-pointer"
                          >
                            AI 字幕
                          </button>
                          {ep.hasCachedSubtitle && (
                            <button
                              disabled={deletingKey === subDeleteKey}
                              onClick={() =>
                                void handleEpisodeDelete(
                                  subDeleteKey,
                                  `确定删除《${ep.title}》已生成的本地英文字幕 (.vtt) 吗？`,
                                  async () => {
                                    await apiRequest(`/api/parent/episodes/${ep.id}/subtitle`, { method: 'DELETE' });
                                    notifySuccess(`已删除《${ep.title}》本地字幕`);
                                    void loadDashboard();
                                  }
                                )
                              }
                              className="px-2 py-1.5 rounded-lg bg-[#FFF0F0] hover:bg-[#FFE0E0] border border-[#F5B7B7] text-[#B83232] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" /> 删字幕
                            </button>
                          )}
                          {ep.hasAiPack && (
                            <button
                              onClick={async () => {
                                try {
                                  const res = await apiRequest<{ pack: AiStudyPack | null }>(`/api/parent/episodes/${ep.id}/ai-pack`);
                                  if (res.pack) {
                                    setPreviewPack({ episodeId: ep.id, title: `${ep.series_title} · ${ep.title}`, pack: res.pack });
                                  }
                                } catch (err) {
                                  reportError(err, '加载学习包详情失败');
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#E8F9F0] hover:bg-[#D2F2E2] border border-[#8EDBB3] text-[#1D7E4C] font-extrabold flex items-center gap-1 cursor-pointer"
                            >
                              <BookOpen className="w-3.5 h-3.5" /> 预览学习包
                            </button>
                          )}
                          <button
                            disabled={generatingPackEpId === ep.id}
                            onClick={async () => {
                              setGeneratingPackEpId(ep.id);
                              notifyInfo(`正在为《${ep.title}》提取核心词、高频短句与互动题...`);
                              try {
                                const res = await apiRequest<{ pack: AiStudyPack }>(`/api/parent/episodes/${ep.id}/ai-pack`, {
                                  method: 'POST',
                                  body: JSON.stringify({ autoTranscribe: autoTranscribeForAi })
                                });
                                notifySuccess(`AI 学习包生成成功：${res.pack.keyWords.length} 个单词 · ${res.pack.quizQuestions.length} 道互动题`);
                                void loadDashboard();
                              } catch (err) {
                                reportError(err, '生成 AI 学习包失败');
                              } finally {
                                setGeneratingPackEpId(null);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#F3EEFF] hover:bg-[#E6DCFC] border border-[#C5B0FA] text-[#5B38B5] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-[#F5923E]" />
                            {generatingPackEpId === ep.id ? '生成中...' : ep.hasAiPack ? '重新生成' : '生成 AI 学习包'}
                          </button>
                          {ep.hasAiPack && (
                            <button
                              disabled={deletingKey === packDeleteKey}
                              onClick={() =>
                                void handleEpisodeDelete(
                                  packDeleteKey,
                                  `确定删除《${ep.title}》的 AI 学习包吗？`,
                                  async () => {
                                    await apiRequest(`/api/parent/episodes/${ep.id}/ai-pack`, { method: 'DELETE' });
                                    if (previewPack?.episodeId === ep.id) {
                                      setPreviewPack(null);
                                    }
                                    notifySuccess(`已删除《${ep.title}》AI 学习包`);
                                    void loadDashboard();
                                  }
                                )
                              }
                              className="px-2 py-1.5 rounded-lg bg-[#FFF0F0] hover:bg-[#FFE0E0] border border-[#F5B7B7] text-[#B83232] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" /> 删学习包
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination Footer */}
              {filteredEpisodes.length > 0 && (
                <div className="pt-2 border-t-2 border-[#EDF5FC] flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[#526A88]">
                  <div>
                    第 {(safeEpisodePage - 1) * episodePageSize + 1}-{Math.min(safeEpisodePage * episodePageSize, filteredEpisodes.length)} 集，共 {filteredEpisodes.length} 集
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeEpisodePage <= 1}
                      onClick={() => setEpisodePage(1)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-[#CDE3F7] text-[#35638E] hover:bg-[#EBF6FF] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      首页
                    </button>
                    <button
                      type="button"
                      disabled={safeEpisodePage <= 1}
                      onClick={() => setEpisodePage(Math.max(1, safeEpisodePage - 1))}
                      className="px-2.5 py-1 rounded-lg bg-white border border-[#CDE3F7] text-[#35638E] hover:bg-[#EBF6FF] flex items-center gap-0.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> 上一页
                    </button>
                    <span className="px-2 text-[#1E3554] font-extrabold">
                      第 {safeEpisodePage} / {totalEpisodePages} 页
                    </span>
                    <button
                      type="button"
                      disabled={safeEpisodePage >= totalEpisodePages}
                      onClick={() => setEpisodePage(Math.min(totalEpisodePages, safeEpisodePage + 1))}
                      className="px-2.5 py-1 rounded-lg bg-white border border-[#CDE3F7] text-[#35638E] hover:bg-[#EBF6FF] flex items-center gap-0.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      下一页 <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={safeEpisodePage >= totalEpisodePages}
                      onClick={() => setEpisodePage(totalEpisodePages)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-[#CDE3F7] text-[#35638E] hover:bg-[#EBF6FF] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      末页
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 3: RULES, SECURITY & AI SETTINGS */}
        {tab === 'settings' && (
          <section className="rounded-[28px] heeler-card p-6 space-y-5">
            <h2 className="font-black text-lg text-[#1E3554]">护眼规则、访问安全与 AI / 科学熏听设置</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-[#526A88] block mb-1">每日护眼看屏上限（分钟，到点自动转纯音频听完）</label>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(Number(e.target.value))}
                  className={INPUT_CLS}
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[#526A88] block mb-1">默认字幕策略（推荐默认盲听无字幕，按需开启）</label>
                <select
                  value={defaultSubMode}
                  onChange={(e) => setDefaultSubMode(e.target.value as 'hidden' | 'en')}
                  className={INPUT_CLS}
                >
                  <option value="hidden">默认隐藏（先盲听练听力）</option>
                  <option value="en">默认显示纯英字幕</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-[#526A88] block mb-1">云服务器视频缓存上限 (GB，超限时保留纯音频并清理旧视频)</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={cacheMaxGb}
                  onChange={(e) => setCacheMaxGb(Number(e.target.value))}
                  className={INPUT_CLS}
                />
              </div>

              <div className="flex items-center gap-3 pt-4">
                <input
                  id="autoQuest"
                  type="checkbox"
                  checked={autoQuest}
                  onChange={(e) => setAutoQuest(e.target.checked)}
                  className="w-4 h-4 accent-[#4A9BE8]"
                />
                <label htmlFor="autoQuest" className="text-sm font-bold text-[#1E3554]">每日自动排布主线新片 + 熟片盲听任务</label>
              </div>
            </div>

            {/* Curfew */}
            <div className="pt-4 border-t-2 border-[#EDF5FC] space-y-3">
              <label className="flex items-center gap-2 text-sm font-black text-[#1E3554]">
                <input
                  type="checkbox"
                  checked={curfewEnabled}
                  onChange={(e) => setCurfewEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#4A9BE8]"
                />
                启用夜间护眼禁播时段
              </label>
              <div className="grid grid-cols-2 gap-3 max-w-md">
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">开始时间</label>
                  <input
                    type="time"
                    value={curfewStart}
                    onChange={(e) => setCurfewStart(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">结束时间</label>
                  <input
                    type="time"
                    value={curfewEnd}
                    onChange={(e) => setCurfewEnd(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            </div>

            {/* Public Cloud Security */}
            <div className="pt-4 border-t-2 border-[#EDF5FC] space-y-3">
              <label className="flex items-center gap-2 text-sm font-black text-[#1E3554]">
                <input
                  type="checkbox"
                  checked={requireFamilyPass}
                  onChange={(e) => setRequireFamilyPass(e.target.checked)}
                  className="w-4 h-4 accent-[#4A9BE8]"
                />
                开启公网家庭访问总口令保护（部署云服务器时建议开启）
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">修改家庭访问口令（留空不改）</label>
                  <input
                    type="password"
                    value={newFamilyPass}
                    onChange={(e) => setNewFamilyPass(e.target.value)}
                    placeholder="至少 4 位字符"
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">修改 6 位家长 PIN 码（留空不改）</label>
                  <input
                    type="password"
                    maxLength={6}
                    value={newParentPin}
                    onChange={(e) => setNewParentPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="6 位数字"
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            </div>

            {/* Optional AI Whisper API */}
            <div className="pt-4 border-t-2 border-[#EDF5FC] space-y-3">
              <h3 className="text-sm font-black text-[#5B38B5] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#F5923E]" />
                可选扩展：AI 语音生成英文字幕（支持 OpenAI Whisper 与阿里云百炼 compatible-mode/v1）
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">API Base URL</label>
                  <input
                    value={whisperBaseUrl}
                    onChange={(e) => setWhisperBaseUrl(e.target.value)}
                    placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">
                    API Key {data.settings.whisper_api_key_configured ? '(已配置)' : ''}
                  </label>
                  <input
                    type="password"
                    value={whisperApiKey}
                    onChange={(e) => setWhisperApiKey(e.target.value)}
                    placeholder="sk-... / gsk_..."
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">模型名</label>
                  <input
                    value={whisperModel}
                    onChange={(e) => setWhisperModel(e.target.value)}
                    placeholder="qwen-audio-3.1-asr-flash / qwen3-asr-flash / whisper-large-v3"
                    className={INPUT_CLS}
                  />
                </div>
              </div>
              <p className="text-[11px] font-semibold text-[#6D85A2]">
                提示：填写阿里云百炼 compatible-mode/v1 时，系统会自动为 qwen-audio-3.1-asr-flash 路由到百炼原生多模态端点（支持词级时间戳对齐），为 qwen3-asr-flash 走 /chat/completions。
              </p>
            </div>

            {/* AI LLM Configuration */}
            <div className="pt-4 border-t-2 border-[#EDF5FC] space-y-3">
              <h3 className="text-sm font-black text-[#2268A8] flex items-center gap-1.5">
                <BookOpen className="w-4 h-4" />
                AI 学习包大模型配置（OpenAI 兼容 Chat API：DeepSeek / 通义千问 / 硅基流动 / 本地 Ollama）
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">LLM Base URL</label>
                  <input
                    value={llmBaseUrl}
                    onChange={(e) => setLlmBaseUrl(e.target.value)}
                    placeholder="https://api.deepseek.com/v1"
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">
                    LLM API Key {data.llm.apiKeyConfigured ? '(已配置)' : '（本地 Ollama 可留空）'}
                  </label>
                  <input
                    type="password"
                    value={llmApiKey}
                    onChange={(e) => setLlmApiKey(e.target.value)}
                    placeholder="sk-..."
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">模型名称</label>
                  <input
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    placeholder="deepseek-chat / qwen-plus"
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            </div>

            {/* Scientific Daily Immersion Rhythm Template */}
            <div className="pt-4 border-t-2 border-[#EDF5FC] space-y-3">
              <h3 className="text-sm font-black text-[#B85712]">科学每日熏听节奏模板（艾宾浩斯间隔重复 + 三时段配比）</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">复习间隔策略</label>
                  <select
                    value={immersionPreset}
                    onChange={(e) => setImmersionPreset(e.target.value as 'standard' | 'intensive')}
                    className={INPUT_CLS}
                  >
                    <option value="standard">标准艾宾浩斯节奏（D+0 / D+1 / D+3 / D+7 / D+14）</option>
                    <option value="intensive">高频强化节奏（D+0 / D+1 / D+2 / D+4 / D+7）</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-[#526A88] block mb-1">冷启动兜底纯听系列（尚无已看熟片时早/晚垫底）</label>
                  <select
                    value={fallbackSeriesId}
                    onChange={(e) => setFallbackSeriesId(e.target.value)}
                    className={INPUT_CLS}
                  >
                    <option value="">不设兜底（提示先看第一集再入池）</option>
                    {data.series.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        [L{s.level}] {s.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="rounded-2xl bg-[#FFF9F0] border-2 border-[#F8CFA0] p-3.5 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-black text-[#B85712]">
                    <input
                      type="checkbox"
                      checked={morningEnabled}
                      onChange={(e) => setMorningEnabled(e.target.checked)}
                      className="accent-[#F5923E]"
                    />
                    早间唤醒纯听（D+1 / D+3）
                  </label>
                  <div className="flex items-center gap-2 text-xs font-bold text-[#7D6346]">
                    <span>目标分钟:</span>
                    <input
                      type="number"
                      min={5}
                      max={60}
                      value={morningMin}
                      onChange={(e) => setMorningMin(Number(e.target.value))}
                      className="w-20 rounded-lg bg-white border-2 border-[#F8CFA0] px-2 py-1 text-[#1E3554]"
                    />
                  </div>
                </div>

                <div className="rounded-2xl bg-[#EBF6FF] border-2 border-[#B3DCFA] p-3.5 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-black text-[#2268A8]">
                    <input
                      type="checkbox"
                      checked={afternoonEnabled}
                      onChange={(e) => setAfternoonEnabled(e.target.checked)}
                      className="accent-[#4A9BE8]"
                    />
                    每日精看新片（承接闯关）
                  </label>
                  <div className="flex items-center gap-2 text-xs font-bold text-[#4B6B8F]">
                    <span>目标分钟:</span>
                    <input
                      type="number"
                      min={5}
                      max={90}
                      value={afternoonMin}
                      onChange={(e) => setAfternoonMin(Number(e.target.value))}
                      className="w-20 rounded-lg bg-white border-2 border-[#B3DCFA] px-2 py-1 text-[#1E3554]"
                    />
                  </div>
                </div>

                <div className="rounded-2xl bg-[#EEF2FA] border-2 border-[#BACAE6] p-3.5 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-black text-[#2A4D7C]">
                    <input
                      type="checkbox"
                      checked={bedtimeEnabled}
                      onChange={(e) => setBedtimeEnabled(e.target.checked)}
                      className="accent-[#3C6E9C]"
                    />
                    睡前熏听（D+0 趁热 + D+7）
                  </label>
                  <div className="flex items-center gap-2 text-xs font-bold text-[#4C6282]">
                    <span>目标分钟:</span>
                    <input
                      type="number"
                      min={5}
                      max={60}
                      value={bedtimeMin}
                      onChange={(e) => setBedtimeMin(Number(e.target.value))}
                      className="w-20 rounded-lg bg-white border-2 border-[#BACAE6] px-2 py-1 text-[#1E3554]"
                    />
                  </div>
                </div>
              </div>
            </div>

            <button
              onClick={async () => {
                try {
                  await apiRequest('/api/parent/settings', {
                    method: 'PUT',
                    body: JSON.stringify({
                      daily_screen_limit_min: dailyLimit,
                      curfew_enabled: curfewEnabled,
                      curfew_start: curfewStart,
                      curfew_end: curfewEnd,
                      default_subtitle_mode: defaultSubMode,
                      auto_quest_enabled: autoQuest,
                      require_family_password: requireFamilyPass,
                      cache_max_gb: cacheMaxGb,
                      new_family_password: newFamilyPass || undefined,
                      new_parent_pin: newParentPin || undefined,
                      whisper_api_base_url: whisperBaseUrl,
                      whisper_api_key: whisperApiKey || undefined,
                      whisper_model: whisperModel,
                      llm_api_base_url: llmBaseUrl,
                      llm_api_key: llmApiKey || undefined,
                      llm_model: llmModel,
                      immersion_preset: immersionPreset,
                      immersion_morning_enabled: morningEnabled,
                      immersion_morning_min: morningMin,
                      immersion_afternoon_enabled: afternoonEnabled,
                      immersion_afternoon_min: afternoonMin,
                      immersion_bedtime_enabled: bedtimeEnabled,
                      immersion_bedtime_min: bedtimeMin,
                      immersion_fallback_series_id: fallbackSeriesId
                    })
                  });
                  setNewFamilyPass('');
                  setNewParentPin('');
                  setWhisperApiKey('');
                  setLlmApiKey('');
                  notifySuccess('所有规则与科学熏听配置已保存！');
                  void loadDashboard();
                } catch (err) {
                  reportError(err, '保存失败');
                }
              }}
              className="px-6 py-3 rounded-2xl heeler-btn-blue font-black text-sm cursor-pointer shadow-md"
            >
              保存全部设置
            </button>
          </section>
        )}
      </main>

      {/* Parent Preview AI Study Pack Modal */}
      {previewPack && (
        <div className="fixed inset-0 z-50 bg-[#1E3554]/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] rounded-[28px] bg-[#FFFDF8] border-2 border-[#B3DCFA] overflow-hidden flex flex-col shadow-2xl">
            <div className="p-4 border-b-2 border-[#E3F0FB] bg-[#F2F9FF] flex items-center justify-between gap-2">
              <div>
                <div className="text-xs text-[#5B38B5] font-extrabold">AI 学习包预览（模型：{previewPack.pack.modelName}）</div>
                <h3 className="text-base font-black text-[#1E3554]">{previewPack.title}</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    try {
                      await apiRequest(`/api/parent/episodes/${previewPack.episodeId}/ai-pack`, { method: 'DELETE' });
                      setPreviewPack(null);
                      notifySuccess('已删除该集 AI 学习包');
                      void loadDashboard();
                    } catch (err) {
                      reportError(err, '删除学习包失败');
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#FFF0F0] border border-[#F5B7B7] text-[#C94444] text-xs font-extrabold cursor-pointer"
                >
                  删除
                </button>
                <button
                  onClick={() => setPreviewPack(null)}
                  className="p-2 rounded-xl bg-white border border-[#CDE3F7] text-[#35638E] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="rounded-2xl bg-[#F4FAFF] border border-[#D7ECFC] p-3 space-y-1">
                <div className="font-extrabold text-[#1E3554]">{previewPack.pack.summaryEn}</div>
                <div className="text-[#526A88] font-semibold">{previewPack.pack.summaryZh}</div>
              </div>
              <div>
                <h4 className="font-black text-[#2268A8] mb-2">核心单词 ({previewPack.pack.keyWords.length})</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {previewPack.pack.keyWords.map((w, i) => (
                    <div key={i} className="rounded-xl bg-white border border-[#DCEBF7] p-2.5">
                      <div className="font-extrabold text-[#1E3554]">{w.word} <span className="text-[#4A9BE8] font-normal">{w.phonetic}</span></div>
                      <div className="text-[#354E6E]">{w.explanationEn}</div>
                      <div className="text-[#6D85A2]">{w.explanationZh}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="font-black text-[#B85712] mb-2">高频短句 ({previewPack.pack.keyPhrases.length})</h4>
                <div className="space-y-1.5">
                  {previewPack.pack.keyPhrases.map((p, i) => (
                    <div key={i} className="rounded-xl bg-[#FFF9F0] border border-[#F8CFA0] p-2.5">
                      <div className="font-extrabold text-[#B85712]">{p.phrase}</div>
                      <div className="text-[#526A88]">{p.usageEn} · {p.usageZh}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="font-black text-[#1D7E4C] mb-2">互动问题 ({previewPack.pack.quizQuestions.length})</h4>
                <div className="space-y-1.5">
                  {previewPack.pack.quizQuestions.map((q, i) => (
                    <div key={i} className="rounded-xl bg-[#F2FCF6] border border-[#B6EBD0] p-2.5">
                      <div className="font-extrabold text-[#1E3554]">{i + 1}. {q.questionEn}</div>
                      <div className="text-[#2D7550]">{q.questionZh} · 答案：{q.options[q.correctIndex]}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  HelpCircle,
  MessageSquareQuote,
  Play,
  Sparkles,
  Star,
  Volume2,
  X,
  XCircle
} from 'lucide-react';
import { apiRequest, formatDuration, reportError } from '../api';
import { speakEnglish } from '../speech';
import type { AiStudyPack, QuizSubmitResult } from '../types';
import { BluePupAvatar, KeepyUppyBalloon } from './HeelerMascots';

export { speakEnglish };

export interface ClipPreviewRequest {
  startSec: number;
  endSec?: number | null;
  label: string;
  sourceTab: 'words' | 'phrases' | 'quiz';
}

interface Props {
  isOpen: boolean;
  pack: AiStudyPack;
  episodeId: number;
  initialTab?: 'words' | 'phrases' | 'quiz';
  isWarmup?: boolean;
  onClose: () => void;
  onPlayClip: (clip: ClipPreviewRequest) => void;
  onSavePhrase?: (text: string, startSec: number, endSec: number) => Promise<void>;
  onStarsEarned?: (stars: number) => void;
}

export const AiStudyModal: React.FC<Props> = ({
  isOpen,
  pack,
  episodeId,
  initialTab = 'words',
  isWarmup = false,
  onClose,
  onPlayClip,
  onSavePhrase,
  onStarsEarned
}) => {
  const [tab, setTab] = useState<'words' | 'phrases' | 'quiz'>(initialTab);
  const [revealedZh, setRevealedZh] = useState<Record<string, boolean>>({});
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [quizResult, setQuizResult] = useState<QuizSubmitResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savedPhrases, setSavedPhrases] = useState<Record<string, boolean>>({});
  const wasOpenRef = useRef(isOpen);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setTab(initialTab);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialTab]);

  const toggleZh = (key: string) => {
    setRevealedZh((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSubmitQuiz = async () => {
    setSubmitting(true);
    try {
      const answerArray = pack.quizQuestions.map((_, idx) => answers[idx] ?? -1);
      const res = await apiRequest<QuizSubmitResult>(`/api/kid/episodes/${episodeId}/quiz-submit`, {
        method: 'POST',
        body: JSON.stringify({ answers: answerArray })
      });
      setQuizResult(res);
      if (res.newStarsEarned > 0 && onStarsEarned) {
        onStarsEarned(res.newStarsEarned);
      }
    } catch (err) {
      reportError(err, '提交答案失败');
    } finally {
      setSubmitting(false);
    }
  };

  const allAnswered = pack.quizQuestions.length > 0 && pack.quizQuestions.every((_, i) => answers[i] !== undefined);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#1E3554]/60 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-6">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-t-[32px] md:rounded-[32px] bg-[#FFFDF8] border-2 border-[#B3DCFA] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-5 border-b-2 border-[#DCEEFD] bg-gradient-to-r from-[#EBF6FF] via-[#F5FAFF] to-[#FFF8EA] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <BluePupAvatar className="w-14 h-14 shrink-0" cheering={!isWarmup} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-black tracking-wider text-[#2778C4]">
                <Sparkles className="w-4 h-4 text-[#F5923E]" />
                {isWarmup ? '30秒看前热身 · 30s Keyword Warmup' : 'AI 英语学习包 · Heeler AI Study Pack'}
              </div>
              <h2 className="text-lg md:text-xl font-black text-[#1E3554] mt-0.5">{pack.summaryEn}</h2>
              {pack.summaryZh && (
                <button
                  onClick={() => toggleZh('summary')}
                  className="text-xs font-bold text-[#526A88] hover:text-[#2778C4] mt-1 flex items-center gap-1 cursor-pointer"
                >
                  <Eye className="w-3 h-3" />
                  {revealedZh['summary'] ? pack.summaryZh : '查看中文大意'}
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isWarmup && (
              <button
                onClick={onClose}
                className="px-4 py-2.5 rounded-2xl heeler-btn-blue font-black text-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-white" />
                开始看动画 Start Watching
              </button>
            )}
            <button
              onClick={onClose}
              title="关闭 · Close"
              className="p-2.5 rounded-xl bg-white hover:bg-[#EBF6FF] border-2 border-[#CDE6FA] text-[#35638E] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 pb-2.5 border-b-2 border-[#EDF5FC] bg-white flex items-center gap-2 overflow-x-auto">
          <button
            onClick={() => setTab('words')}
            className={`px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer border-2 ${
              tab === 'words'
                ? 'bg-[#4A9BE8] border-[#2769A8] text-white'
                : 'bg-[#F4FAFF] border-[#D7ECFC] text-[#4B6B8F] hover:border-[#4A9BE8]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            核心单词 Words ({pack.keyWords.length})
          </button>
          <button
            onClick={() => setTab('phrases')}
            className={`px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer border-2 ${
              tab === 'phrases'
                ? 'bg-[#F5923E] border-[#C26016] text-white'
                : 'bg-[#FFF9F0] border-[#F8CFA0] text-[#9C470B] hover:border-[#F5923E]'
            }`}
          >
            <MessageSquareQuote className="w-4 h-4" />
            高频短句 Phrases ({pack.keyPhrases.length})
          </button>
          <button
            onClick={() => setTab('quiz')}
            className={`px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer border-2 ${
              tab === 'quiz'
                ? 'bg-[#3DB878] border-[#268A56] text-white'
                : 'bg-[#F2FCF6] border-[#B6EBD0] text-[#1D7E4C] hover:border-[#3DB878]'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
            互动小测 Quiz ({pack.quizQuestions.length})
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {tab === 'words' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {pack.keyWords.map((w, idx) => {
                const zhKey = `w-${idx}`;
                return (
                  <div
                    key={`${w.word}-${idx}`}
                    className="rounded-3xl bg-white border-2 border-[#CDE6FA] p-4 space-y-2.5 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-xl font-black text-[#1E3554]">{w.word}</span>
                        {w.phonetic && <span className="text-xs font-mono font-bold text-[#2778C4]">{w.phonetic}</span>}
                        {w.partOfSpeech && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#EBF6FF] text-[#2268A8] font-extrabold">
                            {w.partOfSpeech}
                          </span>
                        )}
                      </div>

                      <button
                        onClick={() => speakEnglish(`${w.word}. ${w.exampleEn}`)}
                        className="p-2 rounded-xl bg-[#EBF6FF] hover:bg-[#D5ECFD] border border-[#B3DCFA] text-[#2778C4] cursor-pointer shrink-0"
                        title="Listen Pronunciation"
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                    </div>

                    <p className="text-sm font-bold text-[#2E486B] leading-snug">{w.explanationEn}</p>

                    {w.exampleEn && (
                      <div className="rounded-xl bg-[#F4FAFF] border border-[#D7ECFC] px-3 py-2 text-xs font-semibold text-[#35638E] italic">
                        &ldquo;{w.exampleEn}&rdquo;
                      </div>
                    )}

                    {w.memoryTipEn && (
                      <div className="text-xs font-bold text-[#1D7E4C]">记忆小贴士 Tip: {w.memoryTipEn}</div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        onClick={() => toggleZh(zhKey)}
                        className="px-2.5 py-1 rounded-lg bg-[#EFF5FB] hover:bg-[#DFECFA] text-xs font-bold text-[#4B6B8F] flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        {revealedZh[zhKey] ? '隐藏中文' : '中文提示'}
                      </button>

                      {w.startSec !== null && (
                        <button
                          onClick={() =>
                            onPlayClip({
                              startSec: w.startSec!,
                              endSec: w.endSec,
                              label: w.word,
                              sourceTab: 'words'
                            })
                          }
                          className="px-3 py-1 rounded-lg bg-[#FFF3E0] hover:bg-[#FFE3BA] border border-[#FACB8E] text-[#B85712] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-[#B85712]" />
                          看原片片段 Play Clip ({formatDuration(w.startSec)})
                        </button>
                      )}
                    </div>

                    {revealedZh[zhKey] && (
                      <div className="rounded-xl bg-[#EDF7FF] border border-[#BFE0FA] px-3 py-2 text-xs font-semibold text-[#22588B] space-y-0.5">
                        <div>释义：{w.explanationZh}</div>
                        {w.memoryTipZh && <div className="text-[#45729D]">记忆：{w.memoryTipZh}</div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'phrases' && (
            <div className="space-y-3">
              {pack.keyPhrases.map((p, idx) => {
                const zhKey = `p-${idx}`;
                const isSaved = savedPhrases[p.phrase];
                return (
                  <div
                    key={`${p.phrase}-${idx}`}
                    className="rounded-3xl bg-[#FFFDF8] border-2 border-[#F8CFA0] p-4 space-y-2 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-black text-[#B85712]">{p.phrase}</h3>
                        <p className="text-sm font-semibold text-[#3B4F6B] mt-0.5">{p.usageEn}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => speakEnglish(p.phrase)}
                          className="p-2 rounded-xl bg-[#EBF6FF] hover:bg-[#D5ECFD] border border-[#B3DCFA] text-[#2778C4] cursor-pointer"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                        {onSavePhrase && (
                          <button
                            onClick={async () => {
                              await onSavePhrase(p.exampleEn || p.phrase, p.startSec ?? 0, p.endSec ?? (p.startSec ?? 0) + 3);
                              setSavedPhrases((prev) => ({ ...prev, [p.phrase]: true }));
                            }}
                            className={`p-2 rounded-xl border cursor-pointer ${
                              isSaved
                                ? 'bg-[#FFF5D6] border-[#F8D06B] text-[#E09210]'
                                : 'bg-white border-[#DCEBF7] text-[#7A92AD] hover:text-[#1E3554]'
                            }`}
                            title="Save to Trophies Notebook"
                          >
                            <Star className={`w-4 h-4 ${isSaved ? 'fill-[#F7B529]' : ''}`} />
                          </button>
                        )}
                      </div>
                    </div>

                    {p.exampleEn && (
                      <div className="rounded-xl bg-white border border-[#F5E0C0] px-3 py-2 text-xs font-semibold text-[#5C4A38] italic">
                        &ldquo;{p.exampleEn}&rdquo;
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        onClick={() => toggleZh(zhKey)}
                        className="px-2.5 py-1 rounded-lg bg-[#FFF5E4] hover:bg-[#FDE6C4] text-xs font-bold text-[#9C470B] flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        {revealedZh[zhKey] ? '隐藏中文' : '中文提示'}
                      </button>
                      {p.startSec !== null && (
                        <button
                          onClick={() =>
                            onPlayClip({
                              startSec: p.startSec!,
                              endSec: p.endSec,
                              label: p.phrase,
                              sourceTab: 'phrases'
                            })
                          }
                          className="px-3 py-1 rounded-lg bg-[#EBF6FF] hover:bg-[#D5ECFD] border border-[#B3DCFA] text-[#2778C4] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-[#2778C4]" />
                          看原片片段 Play Clip ({formatDuration(p.startSec)})
                        </button>
                      )}
                    </div>

                    {revealedZh[zhKey] && (
                      <div className="rounded-xl bg-[#FFF6E8] border border-[#FAD6A5] px-3 py-2 text-xs font-semibold text-[#8A4714]">
                        用法：{p.usageZh}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'quiz' && (
            <div className="space-y-4">
              {quizResult && (
                <div className="rounded-3xl bg-gradient-to-r from-[#FFF6DB] via-[#E8F9F0] to-[#EBF6FF] border-2 border-[#8EDBB3] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <KeepyUppyBalloon className="w-8 h-10" />
                    <div>
                      <div className="text-lg font-black text-[#1E3554]">
                        太棒了！答对 {quizResult.score} / {quizResult.totalQuestions} 题！
                      </div>
                      <div className="text-xs font-extrabold text-[#1D7E4C]">
                        {quizResult.newStarsEarned > 0
                          ? `获得 +${quizResult.newStarsEarned} 颗奖励星星！· Earned +${quizResult.newStarsEarned} stars!`
                          : `本集最高已获 ${quizResult.totalStarsForEpisode} 颗星星 · Best: ${quizResult.totalStarsForEpisode} stars`}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => setQuizResult(null)}
                    className="px-4 py-2 rounded-xl bg-white border-2 border-[#B3DCFA] text-[#2778C4] text-xs font-black cursor-pointer"
                  >
                    再测一次 Try Again
                  </button>
                </div>
              )}

              {pack.quizQuestions.map((q, qIdx) => {
                const chosen = answers[qIdx];
                const resItem = quizResult?.results[qIdx];
                const zhKey = `q-${qIdx}`;
                return (
                  <div
                    key={q.id || qIdx}
                    className="rounded-3xl bg-white border-2 border-[#CDE6FA] p-4 space-y-3 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-black text-[#F5923E]">第 {qIdx + 1} 题 · Question {qIdx + 1}</span>
                          {(q.questionZh || (resItem && q.feedbackZh)) && (
                            <button
                              type="button"
                              onClick={() => toggleZh(zhKey)}
                              className="px-2 py-0.5 rounded-lg bg-[#EFF5FB] hover:bg-[#DFECFA] text-[11px] font-bold text-[#4B6B8F] flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              {revealedZh[zhKey] ? '隐藏中文' : '中文提示'}
                            </button>
                          )}
                        </div>
                        <div className="text-base font-black text-[#1E3554]">{q.questionEn}</div>
                        {revealedZh[zhKey] && q.questionZh && (
                          <div className="rounded-xl bg-[#EDF7FF] border border-[#BFE0FA] px-3 py-1.5 text-xs font-semibold text-[#22588B]">
                            中文提示：{q.questionZh}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => speakEnglish(q.questionEn)}
                        title="朗读题目 · Read Question"
                        className="p-2 rounded-xl bg-[#EBF6FF] hover:bg-[#D5ECFD] border border-[#B3DCFA] text-[#2778C4] shrink-0 cursor-pointer"
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {q.options.map((opt, oIdx) => {
                        const isSelected = chosen === oIdx;
                        let style = 'bg-[#F8FBFF] border-[#D7ECFC] text-[#1E3554] hover:border-[#4A9BE8]';
                        if (resItem) {
                          if (oIdx === resItem.correctIndex) {
                            style = 'bg-[#E8F9F0] border-[#3DB878] text-[#15643B]';
                          } else if (isSelected && !resItem.correct) {
                            style = 'bg-[#FFF0F0] border-[#E87171] text-[#A82A2A]';
                          }
                        } else if (isSelected) {
                          style = 'bg-[#E3F2FD] border-[#4A9BE8] text-[#134E88]';
                        }

                        return (
                          <button
                            key={oIdx}
                            type="button"
                            onClick={() => {
                              speakEnglish(opt);
                              if (!quizResult) {
                                setAnswers((prev) => ({ ...prev, [qIdx]: oIdx }));
                              }
                            }}
                            className={`text-left rounded-2xl border-2 p-3 text-sm font-bold transition flex items-center justify-between gap-2 cursor-pointer ${style}`}
                          >
                            <span>{opt}</span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              <Volume2 className="w-3.5 h-3.5 text-[#4A9BE8]/70" />
                              {resItem && oIdx === resItem.correctIndex && <CheckCircle2 className="w-4 h-4 text-[#28A063]" />}
                              {resItem && isSelected && !resItem.correct && <XCircle className="w-4 h-4 text-[#D94343]" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {q.clipStartSec !== null && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            onPlayClip({
                              startSec: q.clipStartSec!,
                              endSec: null,
                              label: `第 ${qIdx + 1} 题 · Q${qIdx + 1}`,
                              sourceTab: 'quiz'
                            })
                          }
                          className="px-3 py-1 rounded-lg bg-[#FFF3E0] hover:bg-[#FFE3BA] border border-[#FACB8E] text-[#B85712] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-[#B85712]" />
                          看相关片段 Check Clip ({formatDuration(q.clipStartSec)})
                        </button>
                      </div>
                    )}

                    {resItem && (q.feedbackEn || (revealedZh[zhKey] && q.feedbackZh)) && (
                      <div className="rounded-xl bg-[#F2FCF6] border border-[#B6EBD0] px-3 py-2 text-xs space-y-1">
                        {q.feedbackEn && <div className="text-[#1D7E4C] font-extrabold">{q.feedbackEn}</div>}
                        {revealedZh[zhKey] && q.feedbackZh && (
                          <div className="text-[#22588B] font-semibold">中文解析：{q.feedbackZh}</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {!quizResult && pack.quizQuestions.length > 0 && (
                <button
                  disabled={!allAnswered || submitting}
                  onClick={() => void handleSubmitQuiz()}
                  className="w-full py-3.5 rounded-2xl heeler-btn-orange disabled:opacity-45 font-black text-base shadow-md cursor-pointer"
                >
                  {submitting ? '正在批改... Checking...' : '提交答案赢星星 · Submit Quiz'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import fs from 'node:fs';
import type { AppDatabase, EpisodeRow, SeriesRow } from '../db/database.js';
import { resolveLocalFilePath } from '../providers/localFolderProvider.js';
import { convertSubtitleTextToVtt, parseVttCues, type SubtitleCue } from './subtitleUtils.js';
import type { WhisperSubtitleService } from './whisperSubtitleService.js';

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

interface PackRow {
  episode_id: number;
  model_name: string;
  summary_en: string;
  summary_zh: string;
  key_words_json: string;
  key_phrases_json: string;
  quiz_questions_json: string;
  updated_at: string;
}

function tokenizeEnglishWords(input: string): string[] {
  return (input.toLowerCase().match(/[a-z]{2,}/g) ?? []);
}

export function matchSentenceToCue(sentence: string, cues: SubtitleCue[]): SubtitleCue | null {
  if (!sentence.trim() || cues.length === 0) return null;
  const targetTokens = new Set(tokenizeEnglishWords(sentence));
  if (targetTokens.size === 0) return null;

  let bestCue: SubtitleCue | null = null;
  let bestScore = 0;

  for (const cue of cues) {
    const cueTokens = tokenizeEnglishWords(cue.text);
    if (cueTokens.length === 0) continue;
    let overlap = 0;
    for (const token of cueTokens) {
      if (targetTokens.has(token)) overlap++;
    }
    const ratio = overlap / Math.max(1, Math.min(targetTokens.size, cueTokens.length));
    if ((overlap >= 2 || ratio >= 0.45) && ratio > bestScore) {
      bestScore = ratio;
      bestCue = cue;
    }
  }

  return bestCue;
}

function tryParseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  for (const candidate of [trimmed, trimmed.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next repair
    }
  }
  return null;
}

function scanBalancedJsonObjects(text: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        results.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }

  return results;
}

export function extractJsonPayload(raw: string): Record<string, unknown> {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // 1. Markdown fenced blocks (try last to first)
  const fencedMatches = Array.from(withoutThink.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (let i = fencedMatches.length - 1; i >= 0; i--) {
    const parsed = tryParseJsonObject(fencedMatches[i][1]);
    if (parsed) return parsed;
  }

  // 2. Direct JSON object
  const direct = tryParseJsonObject(withoutThink);
  if (direct) return direct;

  // 3. Balanced top-level { ... } substrings (ignores stray braces in prose or inside JSON strings)
  const balanced = scanBalancedJsonObjects(withoutThink);
  for (let i = balanced.length - 1; i >= 0; i--) {
    const parsed = tryParseJsonObject(balanced[i]);
    if (parsed) return parsed;
  }

  // 4. Fallback slice from first { to last }
  const firstBrace = withoutThink.indexOf('{');
  const lastBrace = withoutThink.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const sliced = tryParseJsonObject(withoutThink.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }

  throw new Error('Invalid JSON payload');
}

interface LlmCompletionResponse {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | Array<{ text?: string }> | null;
      reasoning_content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: {
      reasoning_tokens?: number;
    };
  };
}

type JsonRequestOutcome =
  | { ok: true; parsed: Record<string, unknown> }
  | { ok: false; finishReason: string; errorMessage: string };

export class AiStudyPackService {
  private readonly db: AppDatabase;
  private readonly whisper: WhisperSubtitleService;

  constructor(db: AppDatabase, whisper: WhisperSubtitleService) {
    this.db = db;
    this.whisper = whisper;
  }

  public getStudyPack(episodeId: number): AiStudyPack | null {
    const row = this.db.db
      .prepare('SELECT * FROM episode_ai_packs WHERE episode_id = ?')
      .get(episodeId) as unknown as PackRow | undefined;
    if (!row) return null;

    return {
      episodeId: row.episode_id,
      modelName: row.model_name,
      summaryEn: row.summary_en,
      summaryZh: row.summary_zh,
      keyWords: JSON.parse(row.key_words_json) as AiKeyWord[],
      keyPhrases: JSON.parse(row.key_phrases_json) as AiKeyPhrase[],
      quizQuestions: JSON.parse(row.quiz_questions_json) as AiQuizQuestion[],
      updatedAt: row.updated_at
    };
  }

  public deleteStudyPack(episodeId: number): void {
    this.db.db.prepare('DELETE FROM episode_ai_packs WHERE episode_id = ?').run(episodeId);
  }

  public loadEpisodeCues(ep: EpisodeRow): SubtitleCue[] {
    if (ep.cached_vtt_path && fs.existsSync(ep.cached_vtt_path)) {
      return parseVttCues(fs.readFileSync(ep.cached_vtt_path, 'utf8'));
    }
    if (ep.storage_mode === 'local' && ep.subtitle_source_path) {
      try {
        const localRoot = this.db.getSetting('local_media_root');
        const subPath = resolveLocalFilePath(localRoot, ep.subtitle_source_path);
        if (fs.existsSync(subPath)) {
          const ext = subPath.slice(subPath.lastIndexOf('.'));
          return parseVttCues(convertSubtitleTextToVtt(fs.readFileSync(subPath, 'utf8'), ext));
        }
      } catch {
        return [];
      }
    }
    return [];
  }

  private async callLlmChat(
    endpoint: string,
    headers: Record<string, string>,
    body: Record<string, unknown>
  ): Promise<Response> {
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
  }

  private async requestJsonObject(
    endpoint: string,
    headers: Record<string, string>,
    model: string,
    systemPrompt: string,
    userPrompt: string
  ): Promise<JsonRequestOutcome> {
    let maxTokens = 8192;
    let includeResponseFormat = true;
    let includeDisableThinking =
      /aliyuncs\.com|dashscope/i.test(endpoint) ||
      /(?:glm-?5|glm-?4\.5|deepseek-[rv]|qwen3|qwq)/i.test(model);

    let resp: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const payload: Record<string, unknown> = {
        model,
        temperature: 0.3,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      };
      if (includeResponseFormat) {
        payload.response_format = { type: 'json_object' };
      }
      if (includeDisableThinking) {
        payload.enable_thinking = false;
      }

      resp = await this.callLlmChat(endpoint, headers, payload);
      if (resp.ok) {
        break;
      }

      const errBody = await resp.text();
      if (resp.status === 400 || resp.status === 422) {
        if (includeResponseFormat && /response_format|json_object/i.test(errBody)) {
          includeResponseFormat = false;
          continue;
        }
        if (includeDisableThinking && /enable_thinking|thinking/i.test(errBody)) {
          includeDisableThinking = false;
          continue;
        }
        if (maxTokens > 4096 && /max_tokens|range|exceed|limit|maximum/i.test(errBody)) {
          maxTokens = 4096;
          continue;
        }
        if (/unsupported|invalid_parameter|unknown|unrecognized|extra/i.test(errBody)) {
          if (includeDisableThinking) {
            includeDisableThinking = false;
            continue;
          }
          if (includeResponseFormat) {
            includeResponseFormat = false;
            continue;
          }
          if (maxTokens > 4096) {
            maxTokens = 4096;
            continue;
          }
        }
      }

      throw new Error(`AI 大模型请求失败 (HTTP ${resp.status}): ${errBody.slice(0, 220)}`);
    }

    if (!resp || !resp.ok) {
      throw new Error('AI 大模型请求失败: 参数自适应重试后仍未成功');
    }

    const completion = (await resp.json()) as LlmCompletionResponse;
    const choice = completion.choices?.[0];
    const finishReason = choice?.finish_reason || 'unknown';
    const contentField = choice?.message?.content;
    const rawContent = typeof contentField === 'string'
      ? contentField
      : Array.isArray(contentField)
        ? contentField.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('')
        : '';

    const reasoningLen =
      typeof choice?.message?.reasoning_content === 'string'
        ? choice.message.reasoning_content.length
        : 0;
    const completionTokens = completion.usage?.completion_tokens;
    const reasoningTokens = completion.usage?.completion_tokens_details?.reasoning_tokens;

    const diagParts = [`finish_reason=${finishReason}`, `len=${rawContent.length}`];
    if (reasoningLen > 0) diagParts.push(`reasoningLen=${reasoningLen}`);
    if (typeof completionTokens === 'number') diagParts.push(`completion_tokens=${completionTokens}`);
    if (typeof reasoningTokens === 'number') diagParts.push(`reasoning_tokens=${reasoningTokens}`);
    const diag = diagParts.join(', ');

    if (!rawContent) {
      return {
        ok: false,
        finishReason,
        errorMessage:
          finishReason === 'length'
            ? `AI 输出被长度截断且未产出正文 (${diag})（思考过程占满 max_tokens，请关闭深度思考或换非思考模型）`
            : `AI 大模型未返回有效文本内容 (${diag})`
      };
    }

    try {
      return { ok: true, parsed: extractJsonPayload(rawContent) };
    } catch {
      const trimmed = rawContent.trim();
      const head = trimmed.slice(0, 140).replace(/\s+/g, ' ');
      const tail = trimmed.length > 280 ? ` ... ${trimmed.slice(-140).replace(/\s+/g, ' ')}` : '';
      const truncationHint = finishReason === 'length'
        ? '（输出被长度截断，建议简化内容或换支持更长输出的模型）'
        : '';
      return {
        ok: false,
        finishReason,
        errorMessage: `AI 返回内容不是有效 JSON (${diag})${truncationHint}，返回片段: ${head}${tail}`
      };
    }
  }

  public async generateStudyPack(
    episodeId: number,
    options: { autoTranscribe?: boolean; customContext?: string } = {}
  ): Promise<AiStudyPack> {
    const baseUrl = this.db.getSetting('llm_api_base_url').trim().replace(/\/+$/, '');
    const apiKey = this.db.getSetting('llm_api_key').trim();
    const model = this.db.getSetting('llm_model', 'deepseek-chat').trim() || 'deepseek-chat';

    if (!baseUrl) {
      throw new Error('请先在家长后台「护眼规则与 AI 设置」中配置 AI 大模型的 Base URL（例如 DeepSeek / 通义千问 / 本地 Ollama）');
    }
    const isLocalUrl = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);
    if (!apiKey && !isLocalUrl) {
      throw new Error('请先在家长后台配置 AI 大模型的 API Key');
    }

    let ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) {
      throw new Error('剧集不存在');
    }
    const series = this.db.db.prepare('SELECT * FROM series WHERE id = ?').get(ep.series_id) as unknown as SeriesRow;

    let cues = this.loadEpisodeCues(ep);
    if (cues.length === 0 && options.autoTranscribe) {
      await this.whisper.generateEnglishSubtitle(episodeId);
      ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow;
      cues = this.loadEpisodeCues(ep);
    }

    const customContext = options.customContext?.trim() ?? '';
    if (cues.length === 0 && !customContext) {
      throw new Error('该集暂无英文字幕，请先勾选「自动先转写字幕」、在网盘放置同名 .srt 字幕，或输入简短剧情内容后再生成。');
    }

    const transcriptText = cues.length > 0
      ? cues.map((c) => `[${c.startSec.toFixed(1)}s] ${c.text}`).join('\n').slice(0, 14000)
      : `Episode Title: ${series.title} - E${ep.episode_num} ${ep.title}\nParent Notes:\n${customContext}`;

    const systemPrompt = [
      'You are an expert children\'s ESL teacher creating an English immersion study pack for a 6-12 year old child.',
      'Output ONLY a single minified single-line RFC 8259 JSON object (no indentation, no pretty-printing newlines, no markdown fences, no <think> tags, no extra commentary, no trailing commas) with keys:',
      '{"summaryEn":"...","summaryZh":"...","keyWords":[{"word":"explore","phonetic":"/ɪkˈsplɔːr/","partOfSpeech":"verb","explanationEn":"...","explanationZh":"...","exampleEn":"...","startSec":3.5,"memoryTipEn":"...","memoryTipZh":"..."}],"keyPhrases":[{"phrase":"put on our sneakers","usageEn":"...","usageZh":"...","exampleEn":"...","startSec":6.8}],"quizQuestions":[{"id":"q1","questionEn":"...","questionZh":"...","options":["A","B","C","D"],"correctIndex":0,"feedbackEn":"...","feedbackZh":"...","clipStartSec":3.5}]}',
      'Requirements:',
      '- summaryEn: 1 short kid-friendly English sentence; summaryZh: concise Chinese summary.',
      '- keyWords: 5 (up to 6) practical core vocabulary words from the story (skip overly trivial words).',
      '- keyPhrases: 4 high-frequency spoken phrases useful in daily life.',
      '- quizQuestions: 3 fun story comprehension/listening questions with 4 short English options each.',
      '- Keep every explanation, usage, feedback, and memoryTip ultra-concise (under 15 English words / under 18 Chinese characters) and escape internal double quotes as \\".'
    ].join('\n');

    const userPrompt = `Series: ${series.title} (Level ${series.level})\nEpisode: E${ep.episode_num} ${ep.title}\n\nTranscript / Story Context:\n${transcriptText}\n\nReturn the result as a minified JSON object.`;

    const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    let parsed: Record<string, unknown>;
    const fullResult = await this.requestJsonObject(endpoint, headers, model, systemPrompt, userPrompt);
    if (fullResult.ok) {
      parsed = fullResult.parsed;
    } else if (fullResult.finishReason === 'length') {
      const vocabSystemPrompt = [
        'You are an expert children\'s ESL teacher for 6-12 year olds.',
        'Output ONLY a single minified single-line RFC 8259 JSON object (no indentation, no markdown fences, no <think> tags, no trailing commas):',
        '{"summaryEn":"1 short English sentence","summaryZh":"简短中文概要","keyWords":[{"word":"...","phonetic":"/.../","partOfSpeech":"...","explanationEn":"...","explanationZh":"...","exampleEn":"...","startSec":0,"memoryTipEn":"...","memoryTipZh":"..."}]}',
        'Extract 5 core vocabulary words. Keep every explanation and tip under 15 English words / 18 Chinese chars.'
      ].join('\n');
      const partA = await this.requestJsonObject(
        endpoint,
        headers,
        model,
        vocabSystemPrompt,
        userPrompt
      );
      if (!partA.ok) {
        throw new Error(partA.errorMessage);
      }

      const phrasesQuizSystemPrompt = [
        'You are an expert children\'s ESL teacher for 6-12 year olds.',
        'Output ONLY a single minified single-line RFC 8259 JSON object (no indentation, no markdown fences, no <think> tags, no trailing commas):',
        '{"keyPhrases":[{"phrase":"...","usageEn":"...","usageZh":"...","exampleEn":"...","startSec":0}],"quizQuestions":[{"id":"q1","questionEn":"...","questionZh":"...","options":["A","B","C","D"],"correctIndex":0,"feedbackEn":"...","feedbackZh":"...","clipStartSec":0}]}',
        'Extract 4 high-frequency spoken phrases and 3 fun story quiz questions (4 short English options each). Keep every text concise (under 15 English words / 18 Chinese chars).'
      ].join('\n');
      const partB = await this.requestJsonObject(
        endpoint,
        headers,
        model,
        phrasesQuizSystemPrompt,
        userPrompt
      );
      if (!partB.ok) {
        throw new Error(partB.errorMessage);
      }

      parsed = { ...partA.parsed, ...partB.parsed };
    } else {
      throw new Error(fullResult.errorMessage);
    }

    const rawWords = Array.isArray(parsed.keyWords) ? parsed.keyWords : [];
    const rawPhrases = Array.isArray(parsed.keyPhrases) ? parsed.keyPhrases : [];
    const rawQuiz = Array.isArray(parsed.quizQuestions) ? parsed.quizQuestions : [];

    const keyWords: AiKeyWord[] = rawWords.slice(0, 10).map((item) => {
      const w = item as Record<string, unknown>;
      const exampleEn = String(w.exampleEn || '');
      const cue = matchSentenceToCue(exampleEn, cues) ?? matchSentenceToCue(String(w.word || ''), cues);
      const startSec = cue ? cue.startSec : (typeof w.startSec === 'number' ? w.startSec : null);
      const endSec = cue ? cue.endSec : (startSec !== null ? startSec + 3 : null);
      return {
        word: String(w.word || '').trim(),
        phonetic: String(w.phonetic || '').trim(),
        partOfSpeech: String(w.partOfSpeech || '').trim(),
        explanationEn: String(w.explanationEn || '').trim(),
        explanationZh: String(w.explanationZh || '').trim(),
        exampleEn: cue ? cue.text : exampleEn.trim(),
        startSec,
        endSec,
        memoryTipEn: String(w.memoryTipEn || '').trim(),
        memoryTipZh: String(w.memoryTipZh || '').trim()
      };
    }).filter((w) => w.word.length > 0);

    const keyPhrases: AiKeyPhrase[] = rawPhrases.slice(0, 8).map((item) => {
      const p = item as Record<string, unknown>;
      const exampleEn = String(p.exampleEn || p.phrase || '');
      const cue = matchSentenceToCue(exampleEn, cues) ?? matchSentenceToCue(String(p.phrase || ''), cues);
      const startSec = cue ? cue.startSec : (typeof p.startSec === 'number' ? p.startSec : null);
      const endSec = cue ? cue.endSec : (startSec !== null ? startSec + 3.5 : null);
      return {
        phrase: String(p.phrase || '').trim(),
        usageEn: String(p.usageEn || '').trim(),
        usageZh: String(p.usageZh || '').trim(),
        exampleEn: cue ? cue.text : exampleEn.trim(),
        startSec,
        endSec
      };
    }).filter((p) => p.phrase.length > 0);

    const quizQuestions: AiQuizQuestion[] = rawQuiz.slice(0, 6).map((item, idx) => {
      const q = item as Record<string, unknown>;
      const opts = Array.isArray(q.options) ? q.options.map((o) => String(o)) : [];
      const correctIndex = Math.max(0, Math.min(Math.max(0, opts.length - 1), Number(q.correctIndex) || 0));
      const cue = matchSentenceToCue(String(q.feedbackEn || q.questionEn || ''), cues);
      const clipStartSec = cue ? cue.startSec : (typeof q.clipStartSec === 'number' ? q.clipStartSec : null);
      return {
        id: String(q.id || `q${idx + 1}`),
        questionEn: String(q.questionEn || '').trim(),
        questionZh: String(q.questionZh || '').trim(),
        options: opts,
        correctIndex,
        feedbackEn: String(q.feedbackEn || '').trim(),
        feedbackZh: String(q.feedbackZh || '').trim(),
        clipStartSec
      };
    }).filter((q) => q.questionEn.length > 0 && q.options.length >= 2);

    const summaryEn = String(parsed.summaryEn || `${series.title} - ${ep.title}`).trim();
    const summaryZh = String(parsed.summaryZh || '').trim();

    this.db.db.prepare(`
      INSERT INTO episode_ai_packs (
        episode_id, model_name, summary_en, summary_zh,
        key_words_json, key_phrases_json, quiz_questions_json, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(episode_id) DO UPDATE SET
        model_name = excluded.model_name,
        summary_en = excluded.summary_en,
        summary_zh = excluded.summary_zh,
        key_words_json = excluded.key_words_json,
        key_phrases_json = excluded.key_phrases_json,
        quiz_questions_json = excluded.quiz_questions_json,
        updated_at = CURRENT_TIMESTAMP
    `).run(
      episodeId,
      model,
      summaryEn,
      summaryZh,
      JSON.stringify(keyWords),
      JSON.stringify(keyPhrases),
      JSON.stringify(quizQuestions)
    );

    return this.getStudyPack(episodeId)!;
  }
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { extractJsonPayload, matchSentenceToCue } from '../server/media/aiStudyPackService.js';

describe('AiStudyPackService & quiz star rewards', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('extracts JSON from fenced output and accurately aligns sentences to VTT timestamps', () => {
    const raw = '```json\n{"summaryEn":"A sunny adventure","keyWords":[]}\n```';
    const parsed = extractJsonPayload(raw);
    expect(parsed.summaryEn).toBe('A sunny adventure');

    const cues = [
      { index: 0, startSec: 1.2, endSec: 3.4, text: 'Good morning, sunshine!' },
      { index: 1, startSec: 6.8, endSec: 9.5, text: "Let's put on our sneakers and explore!" }
    ];
    const matched = matchSentenceToCue('put on our sneakers and explore', cues);
    expect(matched?.startSec).toBe(6.8);
  });

  it('generates AI Study Pack via OpenAI-compatible API, caches in SQLite, and awards quiz stars without duplication', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-ai-'));
    tempDirs.push(tmpDir);

    const mediaRoot = path.join(tmpDir, 'media');
    const l1Dir = path.join(mediaRoot, 'Level 1', 'Morning Songs');
    fs.mkdirSync(l1Dir, { recursive: true });
    fs.writeFileSync(path.join(l1Dir, '01 Sunshine.mp4'), Buffer.alloc(512, 0x11));
    fs.writeFileSync(
      path.join(l1Dir, '01 Sunshine.srt'),
      `1
00:00:01,500 --> 00:00:04,000
Look outside the window, the birds are singing happily!

2
00:00:05,200 --> 00:00:08,500
Put on your sneakers and let's explore the garden!
`,
      'utf8'
    );

    const ctx = createApp({
      dbPath: path.join(tmpDir, 'test.sqlite'),
      cacheDir: path.join(tmpDir, 'cache')
    });
    ctx.db.setSetting('local_media_root', mediaRoot);
    ctx.db.setSetting('llm_api_base_url', 'https://llm.test/v1');
    ctx.db.setSetting('llm_api_key', 'sk-test-key');
    ctx.db.setSetting('llm_model', 'deepseek-chat');

    await ctx.syncService.syncLibrary('local');
    const ep = ctx.db.db.prepare('SELECT id FROM episodes LIMIT 1').get() as { id: number };

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summaryEn: 'We wake up, hear birds singing, and go explore the garden.',
                summaryZh: '早上醒来听见小鸟唱歌，穿好运动鞋去花园探险。',
                keyWords: [
                  {
                    word: 'explore',
                    phonetic: '/ɪkˈsplɔːr/',
                    partOfSpeech: 'verb',
                    explanationEn: 'To walk around a new place to discover fun things.',
                    explanationZh: '探索；探险',
                    exampleEn: "Put on your sneakers and let's explore the garden!",
                    startSec: 99,
                    memoryTipEn: 'Explore the garden!',
                    memoryTipZh: '记住 explore the garden 去花园探险'
                  }
                ],
                keyPhrases: [
                  {
                    phrase: 'put on your sneakers',
                    usageEn: 'Tell someone to wear their sport shoes before going out.',
                    usageZh: '穿上运动鞋',
                    exampleEn: "Put on your sneakers and let's explore the garden!",
                    startSec: 0
                  }
                ],
                quizQuestions: [
                  {
                    id: 'q1',
                    questionEn: 'What are the birds doing outside?',
                    questionZh: '窗外的小鸟在做什么？',
                    options: ['Sleeping', 'Singing happily', 'Swimming', 'Reading'],
                    correctIndex: 1,
                    feedbackEn: 'The birds are singing happily outside the window!',
                    feedbackZh: '小鸟正在窗外快乐地唱歌！',
                    clipStartSec: 0
                  },
                  {
                    id: 'q2',
                    questionEn: 'What should we put on before exploring?',
                    questionZh: '出发探险前要穿上什么？',
                    options: ['Sneakers', 'Pajamas', 'A winter coat', 'Swimming goggles'],
                    correctIndex: 0,
                    feedbackEn: "Put on your sneakers and let's explore the garden!",
                    feedbackZh: '穿上运动鞋去探险！',
                    clipStartSec: 0
                  }
                ]
              })
            }
          }
        ]
      })
    }) as Response);
    vi.stubGlobal('fetch', fetchMock);

    const agent = request.agent(ctx.app);
    await agent.post('/api/auth/parent-login').send({ pin: '886699' });

    const genRes = await agent.post(`/api/parent/episodes/${ep.id}/ai-pack`).send({});
    expect(genRes.status).toBe(200);
    expect(genRes.body.pack.keyWords[0].word).toBe('explore');
    // Timestamp was corrected from bogus 99 to actual 5.2s from SRT!
    expect(genRes.body.pack.keyWords[0].startSec).toBe(5.2);
    expect(genRes.body.pack.quizQuestions[0].clipStartSec).toBe(1.5);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second read via kid episode API reads cached SQLite pack without calling LLM again
    const kidEpRes = await agent.get(`/api/kid/episodes/${ep.id}`);
    expect(kidEpRes.status).toBe(200);
    expect(kidEpRes.body.aiStudyPack.keyPhrases[0].phrase).toBe('put on your sneakers');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Submit 1/2 correct first -> 1 star
    const attempt1 = await agent.post(`/api/kid/episodes/${ep.id}/quiz-submit`).send({ answers: [1, 2] });
    expect(attempt1.status).toBe(200);
    expect(attempt1.body.score).toBe(1);
    expect(attempt1.body.newStarsEarned).toBe(1);

    // Submit 2/2 correct -> potential = 2 + 2 bonus = 4 stars -> net delta = +3 stars
    const attempt2 = await agent.post(`/api/kid/episodes/${ep.id}/quiz-submit`).send({ answers: [1, 0] });
    expect(attempt2.status).toBe(200);
    expect(attempt2.body.score).toBe(2);
    expect(attempt2.body.newStarsEarned).toBe(3);

    // Re-submitting 2/2 correct grants 0 duplicate stars
    const attempt3 = await agent.post(`/api/kid/episodes/${ep.id}/quiz-submit`).send({ answers: [1, 0] });
    expect(attempt3.body.newStarsEarned).toBe(0);

    const homeRes = await agent.get('/api/kid/home');
    expect(homeRes.body.totalStars).toBe(4);
    expect(homeRes.body.aiPackEpisodeIds).toContain(ep.id);

    ctx.cacheWorker.stop();
    ctx.db.close();
  });

  it('extracts JSON robustly across think tags, trailing commas, and stray braces', () => {
    const withThinkAndTrailingComma = [
      '<think>Let me draft {bad json} first</think>',
      'Here is {note} before the answer:',
      '{"summaryEn":"Bluey plays Keepy Uppy","keyWords":[{"word":"balloon",},],"quizQuestions":[]}',
      'Hope this {helps}!'
    ].join('\n');

    const parsed = extractJsonPayload(withThinkAndTrailingComma);
    expect(parsed.summaryEn).toBe('Bluey plays Keepy Uppy');
    expect((parsed.keyWords as Array<{ word: string }>)[0].word).toBe('balloon');
  });

  it('retries without response_format when unsupported and surfaces finish_reason diagnostics on malformed JSON', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-ai-fallback-'));
    tempDirs.push(tmpDir);

    const mediaRoot = path.join(tmpDir, 'media');
    const l1Dir = path.join(mediaRoot, 'Level 1', 'Bluey');
    fs.mkdirSync(l1Dir, { recursive: true });
    fs.writeFileSync(path.join(l1Dir, '01 Keepy Uppy.mp4'), Buffer.alloc(512, 0x11));
    fs.writeFileSync(
      path.join(l1Dir, '01 Keepy Uppy.srt'),
      '1\n00:00:01,000 --> 00:00:03,000\nKeep the balloon off the floor!\n',
      'utf8'
    );

    const ctx = createApp({
      dbPath: path.join(tmpDir, 'test.sqlite'),
      cacheDir: path.join(tmpDir, 'cache')
    });
    ctx.db.setSetting('local_media_root', mediaRoot);
    ctx.db.setSetting('llm_api_base_url', 'https://llm.test/v1');
    ctx.db.setSetting('llm_api_key', 'sk-test-key');
    ctx.db.setSetting('llm_model', 'glm-5.4');

    await ctx.syncService.syncLibrary('local');
    const ep = ctx.db.db.prepare('SELECT id FROM episodes LIMIT 1').get() as { id: number };

    const seenBodies: Array<Record<string, unknown>> = [];
    let callNum = 0;

    vi.stubGlobal('fetch', vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      seenBodies.push(body);
      callNum++;

      if (callNum === 1) {
        return new Response(JSON.stringify({
          error: { message: 'Invalid parameter: response_format json_object is not supported' }
        }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }

      if (callNum === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: '<think>draft {ignored}</think>{"summaryEn":"Bluey plays Keepy Uppy.","summaryZh":"布鲁伊玩气球不落地游戏。","keyWords":[{"word":"floor","exampleEn":"Keep the balloon off the floor!",},],"keyPhrases":[],"quizQuestions":[]}'
                }
              }
            ]
          })
        } as Response;
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              finish_reason: 'length',
              message: {
                content: '{"summaryEn":"Truncated before closing'
              }
            }
          ]
        })
      } as Response;
    }));

    try {
      const pack = await ctx.aiPacks.generateStudyPack(ep.id);
      expect(pack.summaryEn).toBe('Bluey plays Keepy Uppy.');
      expect(seenBodies[0].max_tokens).toBe(8192);
      expect(seenBodies[0].enable_thinking).toBe(false);
      expect(seenBodies[0].response_format).toEqual({ type: 'json_object' });
      expect(seenBodies[1].response_format).toBeUndefined();
      expect(seenBodies[1].enable_thinking).toBe(false);

      await expect(ctx.aiPacks.generateStudyPack(ep.id)).rejects.toThrow(/finish_reason=length/);
    } finally {
      ctx.cacheWorker.stop();
      ctx.db.close();
    }
  });

  it('strips unsupported enable_thinking and automatically splits into two calls when single-call output is truncated', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-ai-split-'));
    tempDirs.push(tmpDir);

    const mediaRoot = path.join(tmpDir, 'media');
    const l1Dir = path.join(mediaRoot, 'Level 1', 'Peppa Pig');
    fs.mkdirSync(l1Dir, { recursive: true });
    fs.writeFileSync(path.join(l1Dir, '01 Cousin Chloe.mp4'), Buffer.alloc(512, 0x11));
    fs.writeFileSync(
      path.join(l1Dir, '01 Cousin Chloe.srt'),
      '1\n00:00:02,400 --> 00:00:05,100\nEveryone crept quietly into the garden!\n',
      'utf8'
    );

    const ctx = createApp({
      dbPath: path.join(tmpDir, 'test.sqlite'),
      cacheDir: path.join(tmpDir, 'cache')
    });
    ctx.db.setSetting('local_media_root', mediaRoot);
    ctx.db.setSetting('llm_api_base_url', 'https://ws-demo.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
    ctx.db.setSetting('llm_api_key', 'sk-test-key');
    ctx.db.setSetting('llm_model', 'deepseek-v4.1-flash');

    await ctx.syncService.syncLibrary('local');
    const ep = ctx.db.db.prepare('SELECT id FROM episodes LIMIT 1').get() as { id: number };

    const seenBodies: Array<Record<string, unknown>> = [];
    let callNum = 0;

    vi.stubGlobal('fetch', vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      seenBodies.push(body);
      callNum++;

      if (callNum === 1) {
        return new Response(JSON.stringify({
          error: { message: 'unknown parameter: enable_thinking' }
        }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }

      if (callNum === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'length',
                message: {
                  reasoning_content: 'long chain of thought consuming token budget...',
                  content: '{"summaryEn":"Truncated'
                }
              }
            ]
          })
        } as Response;
      }

      if (callNum === 3) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    summaryEn: "Peppa's cousin Chloe visits and plays games.",
                    summaryZh: '佩奇的表姐克洛伊来做客并一起玩游戏。',
                    keyWords: [
                      {
                        word: 'creep',
                        phonetic: '/kriːp/',
                        partOfSpeech: 'verb',
                        explanationEn: 'To move slowly and quietly.',
                        explanationZh: '悄悄地移动',
                        exampleEn: 'Everyone crept quietly into the garden!',
                        startSec: 0,
                        memoryTipEn: 'Creep like a quiet cat!',
                        memoryTipZh: '像小猫一样蹑手蹑脚'
                      }
                    ]
                  })
                }
              }
            ]
          })
        } as Response;
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  keyPhrases: [
                    {
                      phrase: 'into the garden',
                      usageEn: 'Walking from inside to the garden outside.',
                      usageZh: '走进花园里',
                      exampleEn: 'Everyone crept quietly into the garden!',
                      startSec: 0
                    }
                  ],
                  quizQuestions: [
                    {
                      id: 'q1',
                      questionEn: 'Where did everyone go quietly?',
                      questionZh: '大家悄悄地去了哪里？',
                      options: ['Into the garden', 'To the moon', 'Under the bed', 'To school'],
                      correctIndex: 0,
                      feedbackEn: 'Everyone crept quietly into the garden!',
                      feedbackZh: '大家都悄悄进了花园！',
                      clipStartSec: 0
                    }
                  ]
                })
              }
            }
          ]
        })
      } as Response;
    }));

    try {
      const pack = await ctx.aiPacks.generateStudyPack(ep.id);
      expect(seenBodies[0].enable_thinking).toBe(false);
      expect(seenBodies[1].enable_thinking).toBeUndefined();
      expect(seenBodies).toHaveLength(4);

      expect(pack.summaryEn).toBe("Peppa's cousin Chloe visits and plays games.");
      expect(pack.keyWords[0].word).toBe('creep');
      expect(pack.keyWords[0].startSec).toBe(2.4);
      expect(pack.keyPhrases[0].phrase).toBe('into the garden');
      expect(pack.quizQuestions[0].questionEn).toBe('Where did everyone go quietly?');
      expect(pack.quizQuestions[0].clipStartSec).toBe(2.4);
    } finally {
      ctx.cacheWorker.stop();
      ctx.db.close();
    }
  });
});

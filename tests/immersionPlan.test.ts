import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';

function isoDaysAgo(now: Date, days: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12, 0, 0);
  return d.toISOString();
}

describe('ImmersionPlanService Ebbinghaus scheduling & customization', () => {
  const tempDirs: string[] = [];
  const openDbs: Array<{ close: () => void }> = [];

  afterEach(() => {
    for (const db of openDbs) {
      try {
        db.close();
      } catch {
        // already closed
      }
    }
    openDbs.length = 0;
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('assigns D+1/D+3 to Morning, unwatched quest to Afternoon, and D+0/D+7 to Bedtime', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-plan-'));
    tempDirs.push(tmpDir);

    const mediaRoot = path.join(tmpDir, 'media');
    const s1Dir = path.join(mediaRoot, 'Level 1', 'Starter Songs');
    const s2Dir = path.join(mediaRoot, 'Level 2', 'Peppa Adventures');
    fs.mkdirSync(s1Dir, { recursive: true });
    fs.mkdirSync(s2Dir, { recursive: true });

    for (const name of ['01 Day0.mp4', '02 Day1.mp4', '03 Day3.mp4', '04 Day7.mp4', '05 NewQuest.mp4']) {
      fs.writeFileSync(path.join(s2Dir, name), Buffer.alloc(256, 0x22));
    }
    fs.writeFileSync(path.join(s1Dir, '01 Fallback Song.mp4'), Buffer.alloc(256, 0x33));

    const ctx = createApp({
      dbPath: path.join(tmpDir, 'plan.sqlite'),
      cacheDir: path.join(tmpDir, 'cache')
    });
    openDbs.push(ctx.db);
    ctx.db.setSetting('local_media_root', mediaRoot);
    await ctx.syncService.syncLibrary('local');

    // Cold-start test with fallback series configured
    const s1 = ctx.db.db.prepare(`SELECT id FROM series WHERE title = 'Starter Songs'`).get() as { id: number };
    const s2 = ctx.db.db.prepare(`SELECT id FROM series WHERE title = 'Peppa Adventures'`).get() as { id: number };
    ctx.db.setSetting('immersion_fallback_series_id', String(s1.id));
    ctx.db.db.prepare('UPDATE series SET is_primary_quest = 1 WHERE id = ?').run(s2.id);

    const now = new Date(2026, 11, 14, 10, 0, 0);
    const coldPlan = ctx.immersionPlan.buildDailyPlan(now, false);
    expect(coldPlan.slots.find((s) => s.id === 'morning')?.items[0].reviewTag).toBe('Starter Songs');

    // Reset daily_tasks generated during coldPlan so we can verify today's quest auto-selection after episodes are marked watched
    ctx.db.db.prepare('DELETE FROM daily_tasks').run();

    // Mark episodes watched at D+0, D+1, D+3, D+7
    const markWatched = (titleMatch: string, daysAgo: number) => {
      ctx.db.db.prepare(`
        UPDATE episodes
        SET watch_count = 1, in_audio_pool = 1, first_watched_at = ?
        WHERE title LIKE ?
      `).run(isoDaysAgo(now, daysAgo), `%${titleMatch}%`);
    };

    markWatched('Day0', 0);
    markWatched('Day1', 1);
    markWatched('Day3', 3);
    markWatched('Day7', 7);

    const plan = ctx.immersionPlan.buildDailyPlan(now, false);
    const morning = plan.slots.find((s) => s.id === 'morning')!;
    const afternoon = plan.slots.find((s) => s.id === 'afternoon')!;
    const bedtime = plan.slots.find((s) => s.id === 'bedtime')!;

    expect(morning.items.some((i) => i.title.includes('Day1') && i.reviewTag.includes('D+1'))).toBe(true);
    expect(morning.items.some((i) => i.title.includes('Day3') && i.reviewTag.includes('D+3'))).toBe(true);

    expect(afternoon.isQuestGate).toBe(true);
    expect(afternoon.items[0].title).toContain('NewQuest');

    expect(bedtime.items[0].title).toContain('Day0');
    expect(bedtime.items[0].reviewTag).toContain('D+0');
    expect(bedtime.items.some((i) => i.title.includes('Day7') && i.reviewTag.includes('D+7'))).toBe(true);

    // Customize slots: disable morning, change bedtime target to 20 min
    ctx.db.setSetting('immersion_morning_enabled', '0');
    ctx.db.setSetting('immersion_bedtime_min', '20');
    const customPlan = ctx.immersionPlan.buildDailyPlan(now, false);
    expect(customPlan.slots.map((s) => s.id)).toEqual(['afternoon', 'bedtime']);
    expect(customPlan.totalTargetMin).toBe(35);

    ctx.db.close();
  });
});

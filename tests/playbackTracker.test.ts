import { describe, expect, it } from 'vitest';
import { PlaybackTimeTracker } from '../client/src/playbackTracker.js';

describe('PlaybackTimeTracker', () => {
  it('accumulates exact 300 seconds across 5 minutes of 5-second heartbeats', () => {
    const tracker = new PlaybackTimeTracker();
    let now = 1_000_000;
    tracker.start(now);

    let totalSec = 0;
    for (let i = 0; i < 60; i++) {
      now += 5000;
      totalSec += tracker.collect(now, true);
    }

    expect(totalSec).toBe(300);
    expect(tracker.isActive()).toBe(true);
  });

  it('does not reset elapsed time when start() is called repeatedly while active', () => {
    const tracker = new PlaybackTimeTracker();
    tracker.start(10_000);
    tracker.start(12_500);
    tracker.start(14_900);

    expect(tracker.collect(15_000, true)).toBe(5);
  });

  it('preserves sub-second remainders across pause/resume and counts 0 while paused', () => {
    const tracker = new PlaybackTimeTracker();
    tracker.start(1000);
    const firstPause = tracker.pause(3400); // 2400ms -> 2s, remainder 400ms
    expect(firstPause).toBe(2);
    expect(tracker.isActive()).toBe(false);

    // Paused for 60 seconds -> 0s added
    expect(tracker.collect(63_400, false)).toBe(0);

    tracker.start(63_400);
    const secondPause = tracker.pause(66_100); // +2700ms + 400ms remainder = 3100ms -> 3s, remainder 100ms
    expect(secondPause).toBe(3);
    expect(firstPause + secondPause).toBe(5);
  });

  it('prevents double counting when pause() is called multiple times (e.g. onEnded + cleanup)', () => {
    const tracker = new PlaybackTimeTracker();
    tracker.start(10_000);
    expect(tracker.pause(14_200)).toBe(4);
    expect(tracker.pause(14_250)).toBe(0);
    expect(tracker.collect(15_000, false)).toBe(0);
  });
});

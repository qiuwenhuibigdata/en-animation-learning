export class PlaybackTimeTracker {
  private activeSinceMs: number | null = null;
  private remainderMs = 0;

  public start(nowMs = Date.now()): void {
    if (this.activeSinceMs === null) {
      this.activeSinceMs = nowMs;
    }
  }

  public collect(nowMs = Date.now(), keepActive = true): number {
    if (this.activeSinceMs === null) {
      return 0;
    }
    const elapsed = Math.max(0, nowMs - this.activeSinceMs);
    const totalMs = this.remainderMs + elapsed;
    const wholeSec = Math.floor(totalMs / 1000);
    this.remainderMs = totalMs - wholeSec * 1000;
    this.activeSinceMs = keepActive ? nowMs : null;
    return wholeSec;
  }

  public pause(nowMs = Date.now()): number {
    return this.collect(nowMs, false);
  }

  public reset(): void {
    this.activeSinceMs = null;
    this.remainderMs = 0;
  }

  public isActive(): boolean {
    return this.activeSinceMs !== null;
  }
}

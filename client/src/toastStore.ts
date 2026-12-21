export type NoticeType = 'error' | 'success' | 'info';

export interface NoticeItem {
  id: number;
  type: NoticeType;
  title: string;
  message: string;
  meta?: string;
  createdAt: number;
}

type Listener = (notices: NoticeItem[]) => void;

const MAX_NOTICES = 4;
let nextId = 1;
let notices: NoticeItem[] = [];
const listeners = new Set<Listener>();
const timers = new Map<number, number>();

function emit(): void {
  const snapshot = [...notices];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function getNotices(): NoticeItem[] {
  return [...notices];
}

export function subscribeNotices(listener: Listener): () => void {
  listeners.add(listener);
  listener(getNotices());
  return () => {
    listeners.delete(listener);
  };
}

export function dismissNotice(id: number): void {
  const timer = timers.get(id);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timers.delete(id);
  }
  const prevLen = notices.length;
  notices = notices.filter((n) => n.id !== id);
  if (notices.length !== prevLen) {
    emit();
  }
}

export function clearNotices(): void {
  for (const timer of timers.values()) {
    window.clearTimeout(timer);
  }
  timers.clear();
  if (notices.length > 0) {
    notices = [];
    emit();
  }
}

export function pushNotice(input: {
  type: NoticeType;
  title: string;
  message: string;
  meta?: string;
  durationMs?: number;
}): number {
  const id = nextId++;
  const item: NoticeItem = {
    id,
    type: input.type,
    title: input.title,
    message: input.message,
    meta: input.meta,
    createdAt: Date.now()
  };

  const next = [...notices, item];
  while (next.length > MAX_NOTICES) {
    // Prefer dropping oldest non-error notice first so persistent errors stay visible
    const nonErrorIdx = next.findIndex((n) => n.type !== 'error' && n.id !== id);
    const removeIdx = nonErrorIdx !== -1 ? nonErrorIdx : 0;
    const [removed] = next.splice(removeIdx, 1);
    if (removed) {
      const t = timers.get(removed.id);
      if (t !== undefined) {
        window.clearTimeout(t);
        timers.delete(removed.id);
      }
    }
  }

  notices = next;
  emit();

  const durationMs = input.durationMs ?? (input.type === 'error' ? 0 : 4500);
  if (durationMs > 0) {
    const timer = window.setTimeout(() => {
      dismissNotice(id);
    }, durationMs);
    timers.set(id, timer);
  }

  return id;
}

export function notifySuccess(message: string, title = '操作成功'): number {
  return pushNotice({ type: 'success', title, message, durationMs: 4500 });
}

export function notifyInfo(message: string, title = '提示'): number {
  return pushNotice({ type: 'info', title, message, durationMs: 4000 });
}

export function notifyError(message: string, title = '接口请求失败', meta?: string): number {
  return pushNotice({ type: 'error', title, message, meta, durationMs: 0 });
}

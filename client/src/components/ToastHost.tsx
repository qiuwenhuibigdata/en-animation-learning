import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Copy, Info, X } from 'lucide-react';
import { dismissNotice, subscribeNotices, type NoticeItem } from '../toastStore';

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back to execCommand
  }

  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export const ToastHost: React.FC = () => {
  const [items, setItems] = useState<NoticeItem[]>([]);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  useEffect(() => {
    return subscribeNotices(setItems);
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="assertive"
      className="fixed top-4 right-4 left-4 sm:left-auto sm:w-[460px] z-[9999] pointer-events-none flex flex-col gap-2.5"
    >
      {items.map((item) => {
        const isError = item.type === 'error';
        const isSuccess = item.type === 'success';
        const cardStyle = isError
          ? 'bg-[#FFF2F2] border-[#E5484D] text-[#8F1D21]'
          : isSuccess
            ? 'bg-[#E8F9F0] border-[#2FA668] text-[#145935]'
            : 'bg-[#EBF6FF] border-[#4A9BE8] text-[#17518A]';

        return (
          <div
            key={item.id}
            role={isError ? 'alert' : 'status'}
            className={`pointer-events-auto rounded-2xl p-3.5 shadow-2xl border-2 transition-all ${cardStyle}`}
          >
            <div className="flex items-start gap-2.5">
              {isError ? (
                <AlertCircle className="w-5 h-5 text-[#E5484D] shrink-0 mt-0.5" />
              ) : isSuccess ? (
                <CheckCircle2 className="w-5 h-5 text-[#2FA668] shrink-0 mt-0.5" />
              ) : (
                <Info className="w-5 h-5 text-[#4A9BE8] shrink-0 mt-0.5" />
              )}

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-black">{item.title}</span>
                  {item.meta && (
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-white/80 border border-current/20 truncate max-w-[260px]">
                      {item.meta}
                    </span>
                  )}
                </div>

                <div
                  className={
                    isError
                      ? 'text-xs font-semibold whitespace-pre-wrap break-words select-text max-h-48 overflow-y-auto bg-white/60 rounded-xl p-2 border border-[#F5B7B7]'
                      : 'text-xs font-bold whitespace-pre-wrap break-words'
                  }
                >
                  {item.message}
                </div>

                {isError && (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        const fullText = [item.title, item.meta, item.message].filter(Boolean).join('\n');
                        const ok = await copyText(fullText);
                        if (ok) {
                          setCopiedId(item.id);
                          window.setTimeout(() => {
                            setCopiedId((cur) => (cur === item.id ? null : cur));
                          }, 1800);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#FFE5E5] border border-[#F5B7B7] text-[11px] font-extrabold text-[#8F1D21] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === item.id ? (
                        <>
                          <Check className="w-3 h-3 text-[#2FA668]" /> 已复制
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" /> 复制报错
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => dismissNotice(item.id)}
                className="p-1 rounded-lg hover:bg-black/5 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

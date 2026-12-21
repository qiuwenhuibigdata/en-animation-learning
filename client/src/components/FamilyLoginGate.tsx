import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { apiRequest } from '../api';
import { BluePupAvatar, KeepyUppyBalloon, OrangePupAvatar } from './HeelerMascots';

interface Props {
  onSuccess: () => void;
}

export const FamilyLoginGate: React.FC<Props> = ({ onSuccess }) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiRequest('/api/auth/family-login', {
        method: 'POST',
        silent: true,
        body: JSON.stringify({ password })
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : '口令不正确');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen heeler-bg flex items-center justify-center p-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-[32px] heeler-card p-8 space-y-6 relative overflow-hidden"
      >
        <div className="absolute top-3 right-5">
          <KeepyUppyBalloon className="w-10 h-12" />
        </div>

        <div className="flex flex-col items-center text-center gap-3">
          <div className="flex items-end justify-center -space-x-3">
            <BluePupAvatar className="w-20 h-20 drop-shadow" cheering />
            <OrangePupAvatar className="w-16 h-16 drop-shadow" />
          </div>
          <h1 className="text-2xl font-black text-[#1E3554]">Welcome to Heeler Cinema!</h1>
          <p className="text-sm text-[#526A88] font-semibold">
            请输入家庭访问口令（仅首次访问输入，iPad 将自动记住）
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-extrabold text-[#35638E] flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-[#4A9BE8]" />
            家庭口令
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入家庭访问口令"
            autoFocus
            className="w-full rounded-2xl bg-[#F4FAFF] border-2 border-[#BFE0FA] px-4 py-3.5 text-[#1E3554] placeholder-[#8AA4C0] focus:outline-none focus:border-[#4A9BE8] text-lg font-bold"
          />
        </div>

        {error && <p className="text-sm text-[#D94343] font-bold text-center">{error}</p>}

        <button
          type="submit"
          disabled={loading || !password}
          className="w-full rounded-2xl heeler-btn-blue disabled:opacity-50 py-3.5 text-base font-black shadow-md cursor-pointer"
        >
          {loading ? '正在验证...' : '进入英语动画小屋'}
        </button>
      </form>
    </div>
  );
};

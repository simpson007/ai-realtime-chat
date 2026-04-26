'use client';

import { useRouter } from 'next/navigation';
import { Lock, Sparkles, X } from 'lucide-react';
import { useChatStore } from '@/store/useChatStore';

const PROMPT_COPY = {
  quota: {
    title: '需要登录后继续使用',
    description: '世界大厅仍可游客参与，但私有会话、附件上传和更多 AI 次数需要登录后解锁。',
  },
  profile: {
    title: '请先登录再编辑资料',
    description: '登录后即可修改用户名和头像，并把你的身份同步到多台设备。',
  },
} as const;

export function GuestPromptModal() {
  const router = useRouter();
  const loginPromptReason = useChatStore((state) => state.loginPromptReason);
  const closeLoginPrompt = useChatStore((state) => state.closeLoginPrompt);

  if (!loginPromptReason) return null;

  const copy = PROMPT_COPY[loginPromptReason];

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/30 px-4 backdrop-blur-sm">
      <div className="w-full max-w-sm overflow-hidden rounded-[28px] bg-white shadow-2xl shadow-slate-900/10">
        <div className="relative bg-[linear-gradient(135deg,rgba(124,58,237,0.10),rgba(37,99,235,0.08))] px-6 pb-5 pt-6">
          <button
            onClick={closeLoginPrompt}
            className="absolute right-4 top-4 rounded-xl p-2 text-slate-400 transition-colors hover:bg-white/70 hover:text-slate-600"
            title="关闭"
          >
            <X size={16} />
          </button>
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-white shadow-lg shadow-primary/20">
            <Lock size={18} />
          </div>
          <h3 className="mt-4 text-xl font-semibold text-slate-900">{copy.title}</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">{copy.description}</p>
        </div>

        <div className="px-6 py-5">
          <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-sm text-slate-500">
            <div className="flex items-center gap-2 font-medium text-slate-700">
              <Sparkles size={15} className="text-primary" />
              账号登录后自动同步
            </div>
            <p className="mt-1 leading-6">会话、资料、附件和权限会直接绑定到你的账号身份。</p>
          </div>

          <div className="mt-4 flex gap-3">
            <button
              onClick={() => {
                closeLoginPrompt();
                router.push('/login');
              }}
              className="flex-1 rounded-2xl bg-primary px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-primary-dark"
            >
              去登录
            </button>
            <button
              onClick={closeLoginPrompt}
              className="flex-1 rounded-2xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50"
            >
              稍后再说
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

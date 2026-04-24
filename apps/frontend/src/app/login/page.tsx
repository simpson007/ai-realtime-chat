'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Lock, Sparkles } from 'lucide-react';
import { setLoggedInState } from '@/lib/guestAccess';

export default function LoginPage() {
  const router = useRouter();

  const handleDevLogin = () => {
    setLoggedInState(true);
    router.push('/');
    router.refresh();
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[radial-gradient(circle_at_top,#f5f3ff,transparent_35%),linear-gradient(180deg,#ffffff,#f8fafc)] px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-[32px] border border-white/70 bg-white/90 shadow-2xl shadow-slate-200/80 backdrop-blur">
        <div className="border-b border-slate-100 px-6 pb-6 pt-6">
          <Link href="/" className="inline-flex items-center gap-2 text-sm text-slate-400 transition-colors hover:text-slate-600">
            <ArrowLeft size={16} />
            返回聊天
          </Link>
          <div className="mt-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-white shadow-lg shadow-primary/20">
            <Lock size={18} />
          </div>
          <h1 className="mt-4 text-2xl font-semibold text-slate-900">登录入口</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            当前仓库还没有接入正式账号系统，这里先提供一个可进入的登录入口，方便把游客转化流程跑通。
          </p>
        </div>

        <div className="px-6 py-6">
          <div className="rounded-3xl border border-slate-100 bg-slate-50 px-4 py-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <Sparkles size={15} className="text-primary" />
              开发阶段体验登录
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              点击下方按钮会在当前设备上标记为已登录，用来验证登录入口、游客配额和资料编辑解锁后的前端流程。
            </p>
          </div>

          <button
            onClick={handleDevLogin}
            className="mt-5 w-full rounded-2xl bg-primary px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-primary-dark"
          >
            继续登录
          </button>

          <Link
            href="/"
            className="mt-3 block w-full rounded-2xl border border-slate-200 px-4 py-3 text-center text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50"
          >
            暂时继续游客模式
          </Link>
        </div>
      </div>
    </main>
  );
}

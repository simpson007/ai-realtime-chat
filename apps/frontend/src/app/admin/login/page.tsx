'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Loader2, Lock, Shield, UserRound } from 'lucide-react';
import { normalizeLoginIdentifier, signInWithPassword } from '@/lib/auth';
import { fetchCurrentUser } from '@/lib/backend';
import { useChatStore } from '@/store/useChatStore';

function getAdminFieldErrorState(error: string) {
  const normalized = String(error || '').trim();
  const next = {
    identifier: false,
    password: false,
  };

  if (!normalized) {
    return next;
  }

  if (normalized.includes('请输入管理员用户名或邮箱')) {
    next.identifier = true;
    return next;
  }

  if (normalized.includes('邮箱或密码不正确')) {
    next.identifier = true;
    next.password = true;
    return next;
  }

  return next;
}

export default function AdminLoginPage() {
  const router = useRouter();
  const authStatus = useChatStore((state) => state.authStatus);
  const accessToken = useChatStore((state) => state.accessToken);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nextPath, setNextPath] = useState('/admin');
  const fieldErrors = getAdminFieldErrorState(error);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const next = params.get('next');
    if (next && next.startsWith('/')) {
      setNextPath(next);
    }
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated' || !accessToken) return;

    (async () => {
      try {
        const currentUser = await fetchCurrentUser(accessToken);
        if (currentUser.profile.role === 'admin') {
          router.replace('/admin');
          return;
        }
        setError('当前账号不是管理员，请使用管理员账号登录。');
      } catch {
        // Ignore bootstrap errors here and let the form handle re-login.
      }
    })();
  }, [accessToken, authStatus, router]);

  const handleSubmit = async () => {
    setBusy(true);
    setError('');

    try {
      const loginIdentifier = normalizeLoginIdentifier(identifier);
      if (!loginIdentifier) {
        throw new Error('请输入管理员用户名或邮箱');
      }

      const { error: signInError } = await signInWithPassword(loginIdentifier, password);
      if (signInError) throw signInError;

      const currentUser = await fetchCurrentUser();
      if (currentUser.profile.role !== 'admin') {
        throw new Error('当前账号没有管理员权限');
      }

      router.replace(nextPath);
    } catch (submitError: any) {
      setError(submitError?.message || '管理员登录失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[radial-gradient(circle_at_top,#dcfce7,transparent_32%),linear-gradient(180deg,#f8fafc,#eef2ff)] px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-[32px] border border-white/70 bg-white/90 shadow-2xl shadow-slate-200/80 backdrop-blur">
        <div className="border-b border-slate-100 px-6 pb-6 pt-6">
          <Link href="/" className="inline-flex items-center gap-2 text-sm text-slate-400 transition-colors hover:text-slate-600">
            <ArrowLeft size={16} />
            返回聊天
          </Link>
          <div className="mt-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/20">
            <Shield size={18} />
          </div>
          <h1 className="mt-4 text-2xl font-semibold text-slate-900">管理员登录</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            只有已登录且具备 admin 权限的账号，才能进入后台管理页面。
          </p>
        </div>

        <div className="px-6 py-6">
          <div className="rounded-3xl border border-emerald-100 bg-emerald-50 px-4 py-4">
            <div className="flex items-center gap-2 text-sm font-medium text-emerald-700">
              <Lock size={15} />
              支持用户名或邮箱登录
            </div>
            <p className="mt-2 text-sm leading-6 text-emerald-700/80">
              输入管理员用户名时，系统会自动映射到管理员账号邮箱。
            </p>
          </div>

          <div className="mt-5 space-y-3">
            <div className="relative">
              <UserRound size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={identifier}
                onChange={(event) => {
                  setIdentifier(event.target.value);
                  if (fieldErrors.identifier) setError('');
                }}
                placeholder="管理员用户名或邮箱"
                className={`w-full rounded-2xl border py-3 pl-11 pr-4 text-sm text-slate-700 outline-none ${
                  fieldErrors.identifier
                    ? 'border-rose-300 bg-rose-50/60 focus:border-rose-400'
                    : 'border-slate-200 focus:border-emerald-500/40'
                }`}
              />
            </div>

            <input
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (fieldErrors.password) setError('');
              }}
              placeholder="密码"
              type="password"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void handleSubmit();
                }
              }}
              className={`w-full rounded-2xl border px-4 py-3 text-sm text-slate-700 outline-none ${
                fieldErrors.password
                  ? 'border-rose-300 bg-rose-50/60 focus:border-rose-400'
                  : 'border-slate-200 focus:border-emerald-500/40'
              }`}
            />

            {error && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                <div className="flex items-start gap-2">
                  <AlertCircle size={16} className="mt-0.5 shrink-0" />
                  <div>
                    <div className="font-medium">登录失败</div>
                    <div className="mt-1 leading-6">{error}</div>
                  </div>
                </div>
              </div>
            )}

            <button
              onClick={() => void handleSubmit()}
              disabled={busy || !identifier.trim() || !password.trim()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              登录后台
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

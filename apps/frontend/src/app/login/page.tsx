'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Loader2, Lock, Mail, Sparkles } from 'lucide-react';
import { signInWithPassword, signUpWithPassword } from '@/lib/auth';
import { useChatStore } from '@/store/useChatStore';

function getFieldErrorState(mode: 'signin' | 'signup', error: string) {
  const normalized = String(error || '').trim();
  const next = {
    email: false,
    password: false,
    displayName: false,
  };

  if (!normalized) {
    return next;
  }

  if (normalized.includes('邮箱或密码不正确')) {
    next.email = true;
    next.password = true;
    return next;
  }

  if (normalized.includes('邮箱格式')) {
    next.email = true;
    return next;
  }

  if (normalized.includes('密码长度')) {
    next.password = true;
    return next;
  }

  if (mode === 'signup' && normalized.includes('显示名称')) {
    next.displayName = true;
    return next;
  }

  return next;
}

export default function LoginPage() {
  const router = useRouter();
  const authStatus = useChatStore((state) => state.authStatus);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const fieldErrors = getFieldErrorState(mode, error);

  useEffect(() => {
    if (authStatus === 'authenticated') {
      router.replace('/');
    }
  }, [authStatus, router]);

  const handleSubmit = async () => {
    setBusy(true);
    setError('');
    setMessage('');

    try {
      if (mode === 'signin') {
        const { error: signInError } = await signInWithPassword(email.trim(), password);
        if (signInError) throw signInError;
        router.replace('/');
        return;
      }

      const { error: signUpError } = await signUpWithPassword(
        email.trim(),
        password,
        displayName.trim(),
      );
      if (signUpError) throw signUpError;
      router.replace('/');
    } catch (submitError: any) {
      setError(submitError?.message || '登录失败，请稍后重试');
    } finally {
      setBusy(false);
    }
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
            登录后可以获得私有会话、正式身份、附件上传和多设备同步能力。
          </p>
        </div>

        <div className="px-6 py-6">
          <div className="rounded-3xl border border-slate-100 bg-slate-50 px-4 py-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <Sparkles size={15} className="text-primary" />
              {mode === 'signin' ? '邮箱密码登录' : '创建新账号'}
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              {mode === 'signin'
                ? '使用邮箱和密码进入你的账号，继续你的聊天记录和个人资料。'
                : '注册后会自动创建个人资料，并立即进入聊天。'}
            </p>
          </div>

          <div className="mt-5 space-y-3">
            {mode === 'signup' && (
              <input
                value={displayName}
                onChange={(event) => {
                  setDisplayName(event.target.value);
                  if (fieldErrors.displayName) setError('');
                }}
                placeholder="显示名称"
                className={`w-full rounded-2xl border px-4 py-3 text-sm text-slate-700 outline-none ${
                  fieldErrors.displayName
                    ? 'border-rose-300 bg-rose-50/60 focus:border-rose-400'
                    : 'border-slate-200 focus:border-primary/40'
                }`}
              />
            )}

            <div className="relative">
              <Mail size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (fieldErrors.email) setError('');
                }}
                placeholder="邮箱地址"
                type="email"
                className={`w-full rounded-2xl border py-3 pl-11 pr-4 text-sm text-slate-700 outline-none ${
                  fieldErrors.email
                    ? 'border-rose-300 bg-rose-50/60 focus:border-rose-400'
                    : 'border-slate-200 focus:border-primary/40'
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
              className={`w-full rounded-2xl border px-4 py-3 text-sm text-slate-700 outline-none ${
                fieldErrors.password
                  ? 'border-rose-300 bg-rose-50/60 focus:border-rose-400'
                  : 'border-slate-200 focus:border-primary/40'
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
            {message && <p className="text-sm text-emerald-600">{message}</p>}

            <button
              onClick={handleSubmit}
              disabled={busy || !email.trim() || !password.trim() || (mode === 'signup' && !displayName.trim())}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-70"
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              {mode === 'signin' ? '登录' : '注册'}
            </button>
          </div>

          <button
            onClick={() => {
              setMode((current) => current === 'signin' ? 'signup' : 'signin');
              setError('');
              setMessage('');
            }}
            className="mt-3 block w-full rounded-2xl border border-slate-200 px-4 py-3 text-center text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50"
          >
            {mode === 'signin' ? '还没有账号？去注册' : '已有账号？返回登录'}
          </button>
        </div>
      </div>
    </main>
  );
}

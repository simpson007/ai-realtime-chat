'use client';

import { buildBackendUrl } from './backend';
import { getSupabaseBrowserClient } from './supabase';

const STORAGE_BUCKET = String(process.env.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET || 'chat-assets').trim() || 'chat-assets';

function mapAuthErrorMessage(message?: string) {
  const normalized = String(message || '').trim().toLowerCase();

  if (!normalized) {
    return '登录失败，请稍后重试。';
  }

  if (
    normalized.includes('invalid login credentials') ||
    normalized.includes('invalid credentials') ||
    normalized.includes('email not confirmed') ||
    normalized.includes('invalid_grant')
  ) {
    return '邮箱或密码不正确，请检查后重试。';
  }

  if (normalized.includes('user already registered')) {
    return '该邮箱已注册，请直接登录。';
  }

  if (normalized.includes('password should be at least')) {
    return '密码长度过短，请至少输入 6 位。';
  }

  if (normalized.includes('unable to validate email address')) {
    return '邮箱格式不正确，请检查后重试。';
  }

  if (normalized.includes('email rate limit exceeded') || normalized.includes('rate limit')) {
    return '操作过于频繁，请稍后再试。';
  }

  if (normalized.includes('network') || normalized.includes('fetch')) {
    return '网络连接异常，请检查网络后重试。';
  }

  return String(message || '登录失败，请稍后重试。');
}

function normalizeFileExtension(file: File) {
  const ext = file.name.split('.').pop()?.trim().toLowerCase();
  return ext || 'bin';
}

export async function signInWithPassword(email: string, password: string) {
  const result = await getSupabaseBrowserClient().auth.signInWithPassword({ email, password });

  if (result.error) {
    return {
      ...result,
      error: new Error(mapAuthErrorMessage(result.error.message)),
    };
  }

  return result;
}

export function normalizeLoginIdentifier(identifier: string) {
  const normalized = String(identifier || '').trim().toLowerCase();
  if (!normalized) return '';
  if (normalized.includes('@')) return normalized;
  return `${normalized}@admin.local`;
}

export async function signUpWithPassword(email: string, password: string, displayName?: string) {
  const response = await fetch(buildBackendUrl('/api/auth/register'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      password,
      displayName: displayName || email.split('@')[0],
    }),
  });

  if (!response.ok) {
    let message = '注册失败，请稍后重试';

    try {
      const payload = await response.json();
      if (payload?.error) {
        message = mapAuthErrorMessage(String(payload.error));
      }
    } catch {
      const fallback = await response.text();
      if (fallback) {
        message = mapAuthErrorMessage(fallback);
      }
    }

    throw new Error(message);
  }

  return signInWithPassword(email, password);
}

export async function signOutFromSupabase() {
  return getSupabaseBrowserClient().auth.signOut();
}

export async function getAccessToken() {
  const { data } = await getSupabaseBrowserClient().auth.getSession();
  return data.session?.access_token || '';
}

export async function uploadUserAsset(file: File, folder: 'avatars' | 'attachments') {
  const supabase = getSupabaseBrowserClient();
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;

  if (!userId) {
    throw new Error('请先登录后再上传文件');
  }

  const storagePath = `${userId}/${folder}/${Date.now()}-${crypto.randomUUID()}.${normalizeFileExtension(file)}`;
  const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(storagePath, file, {
    cacheControl: '3600',
    contentType: file.type || undefined,
    upsert: false,
  });

  if (error) {
    throw error;
  }

  const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
  return {
    storagePath,
    url: data.publicUrl,
  };
}

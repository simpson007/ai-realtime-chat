'use client';

import { buildBackendUrl } from './backend';
import { getSupabaseBrowserClient } from './supabase';

const STORAGE_BUCKET = String(process.env.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET || 'chat-assets').trim() || 'chat-assets';

function normalizeFileExtension(file: File) {
  const ext = file.name.split('.').pop()?.trim().toLowerCase();
  return ext || 'bin';
}

export async function signInWithPassword(email: string, password: string) {
  return getSupabaseBrowserClient().auth.signInWithPassword({ email, password });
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
        message = String(payload.error);
      }
    } catch {
      const fallback = await response.text();
      if (fallback) {
        message = fallback;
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

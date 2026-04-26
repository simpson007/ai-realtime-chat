import { Conversation, Message } from '@shared/types/chat';
import { getSupabaseBrowserClient } from './supabase';

const rawBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL?.trim() || '';

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

function resolveRuntimeBackendBaseUrl() {
  if (rawBackendUrl) {
    return trimTrailingSlash(rawBackendUrl);
  }

  if (typeof window === 'undefined') {
    return '';
  }

  const { protocol, hostname, port } = window.location;
  const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';

  if (isLocalhost && port !== '3001') {
    return `${protocol}//${hostname}:3001`;
  }

  return '';
}

export function buildBackendUrl(path: string) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const backendBaseUrl = resolveRuntimeBackendBaseUrl();
  return backendBaseUrl ? `${backendBaseUrl}${normalizedPath}` : normalizedPath;
}

export function getSocketServerUrl() {
  const backendBaseUrl = resolveRuntimeBackendBaseUrl();
  return backendBaseUrl || undefined;
}

interface ConversationListResponse {
  publicConversation: Conversation;
  privateConversations: Conversation[];
}

interface ConversationDetailResponse {
  conversation: Conversation;
  messages: Message[];
}

interface CurrentUserResponse {
  ok: boolean;
  user: {
    id: string;
    email: string;
  };
  profile: {
    id: string;
    email: string;
    displayName: string;
    avatarUrl: string;
    role: string;
    isInvisible: boolean;
  };
}

async function getAccessToken() {
  const { data } = await getSupabaseBrowserClient().auth.getSession();
  return data.session?.access_token || '';
}

async function requestBackend<T>(path: string, init?: RequestInit, tokenOverride?: string) {
  const token = tokenOverride ?? await getAccessToken();
  const headers = new Headers(init?.headers || {});

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(buildBackendUrl(path), {
    ...init,
    headers,
    cache: 'no-store',
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || `Request failed: ${response.status}`);
  }

  return response.json() as Promise<T>;
}

export function fetchConversationList() {
  return requestBackend<ConversationListResponse>('/api/conversations');
}

export function fetchConversationDetail(conversationId: string) {
  return requestBackend<ConversationDetailResponse>(`/api/conversations/${conversationId}`);
}

export function createPrivateConversation(title?: string) {
  return requestBackend<ConversationDetailResponse>('/api/conversations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title }),
  });
}

export function clearPrivateConversations() {
  return requestBackend<{ ok: true }>('/api/conversations/private', {
    method: 'DELETE',
  });
}

export function deletePrivateConversation(conversationId: string) {
  return requestBackend<{ ok: true }>(`/api/conversations/${conversationId}`, {
    method: 'DELETE',
  });
}

export function fetchCurrentUser(tokenOverride?: string) {
  return requestBackend<CurrentUserResponse>('/api/me', undefined, tokenOverride);
}

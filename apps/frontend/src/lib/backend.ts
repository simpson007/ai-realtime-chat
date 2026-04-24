import { Conversation, Message } from '@shared/types/chat';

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

async function requestBackend<T>(path: string, init?: RequestInit) {
  const response = await fetch(buildBackendUrl(path), {
    ...init,
    cache: 'no-store',
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || `Request failed: ${response.status}`);
  }

  return response.json() as Promise<T>;
}

export function fetchConversationList() {
  const ownerId = typeof window === 'undefined'
    ? ''
    : window.localStorage.getItem('chat-persistent-user-id') || '';
  return requestBackend<ConversationListResponse>(`/api/conversations?ownerId=${encodeURIComponent(ownerId)}`);
}

export function fetchConversationDetail(conversationId: string) {
  const ownerId = typeof window === 'undefined'
    ? ''
    : window.localStorage.getItem('chat-persistent-user-id') || '';
  return requestBackend<ConversationDetailResponse>(`/api/conversations/${conversationId}?ownerId=${encodeURIComponent(ownerId)}`);
}

export function createPrivateConversation(title?: string) {
  const ownerId = typeof window === 'undefined'
    ? ''
    : window.localStorage.getItem('chat-persistent-user-id') || '';
  return requestBackend<ConversationDetailResponse>('/api/conversations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ownerId, title }),
  });
}

export function clearPrivateConversations() {
  const ownerId = typeof window === 'undefined'
    ? ''
    : window.localStorage.getItem('chat-persistent-user-id') || '';
  return requestBackend<{ ok: true }>(`/api/conversations/private?ownerId=${encodeURIComponent(ownerId)}`, {
    method: 'DELETE',
  });
}

export function deletePrivateConversation(conversationId: string) {
  const ownerId = typeof window === 'undefined'
    ? ''
    : window.localStorage.getItem('chat-persistent-user-id') || '';
  return requestBackend<{ ok: true }>(`/api/conversations/${conversationId}?ownerId=${encodeURIComponent(ownerId)}`, {
    method: 'DELETE',
  });
}

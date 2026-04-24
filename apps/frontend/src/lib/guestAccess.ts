export const GUEST_DAILY_AI_LIMIT = 5;

const GUEST_AI_QUOTA_STORAGE_KEY = 'chat-guest-ai-quota';
const USER_LOGIN_STATE_STORAGE_KEY = 'chat-user-logged-in';

export type LoginPromptReason = 'quota' | 'profile';

export interface GuestAiUsage {
  dateKey: string;
  used: number;
  remaining: number;
  limit: number;
}

function getLocalDayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeUsage(rawUsed: number, dateKey: string): GuestAiUsage {
  const used = Math.max(0, Math.min(GUEST_DAILY_AI_LIMIT, Number.isFinite(rawUsed) ? rawUsed : 0));

  return {
    dateKey,
    used,
    remaining: Math.max(0, GUEST_DAILY_AI_LIMIT - used),
    limit: GUEST_DAILY_AI_LIMIT,
  };
}

export function isLoggedIn() {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(USER_LOGIN_STATE_STORAGE_KEY) === 'true';
}

export function setLoggedInState(next: boolean) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(USER_LOGIN_STATE_STORAGE_KEY, String(next));
}

export function getGuestAiUsage() {
  const dateKey = getLocalDayKey();
  if (typeof window === 'undefined') {
    return normalizeUsage(0, dateKey);
  }

  const raw = window.localStorage.getItem(GUEST_AI_QUOTA_STORAGE_KEY);
  if (!raw) return normalizeUsage(0, dateKey);

  try {
    const parsed = JSON.parse(raw) as { dateKey?: string; used?: number };
    if (parsed.dateKey !== dateKey) {
      return normalizeUsage(0, dateKey);
    }

    return normalizeUsage(Number(parsed.used || 0), dateKey);
  } catch {
    return normalizeUsage(0, dateKey);
  }
}

export function consumeGuestAiUsage() {
  const current = getGuestAiUsage();
  const next = normalizeUsage(current.used + 1, current.dateKey);

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(GUEST_AI_QUOTA_STORAGE_KEY, JSON.stringify({
      dateKey: next.dateKey,
      used: next.used,
    }));
  }

  return next;
}

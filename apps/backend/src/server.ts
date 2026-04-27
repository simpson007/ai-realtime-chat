import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import { createServer } from 'http';
import { randomUUID, timingSafeEqual } from 'crypto';
import cors from 'cors';
import OpenAI from 'openai';
import { Server, Socket } from 'socket.io';
import { User } from '@supabase/supabase-js';
import { v4 as uuidv4 } from 'uuid';
import { checkSensitiveWords } from './utils/sensitiveWords';
import { supabaseAdmin } from './lib/supabase';

type ProviderDefault = { baseURL: string; model: string };

type GlobalConfig = {
  enabled: boolean;
  systemPrompt: string;
  temperature: number;
  triggerPrefix: string;
  defaultModelAlias: string;
};

type ProfileRow = {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string;
  role: 'user' | 'admin';
  is_invisible: boolean;
  is_banned: boolean;
  banned_reason: string;
  is_muted: boolean;
  muted_reason: string;
  created_at: string;
  updated_at: string;
};

type ConversationRow = {
  id: string;
  owner_id: string | null;
  title: string;
  scope: 'public' | 'private';
  description: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

type MessageRow = {
  id: string;
  conversation_id: string;
  conversation_scope: 'public' | 'private';
  sender_user_id: string | null;
  sender_type: 'user' | 'ai' | 'system';
  sender_name: string;
  sender_avatar: string;
  content: string;
  attachment: any;
  is_streaming: boolean;
  created_at: string;
};

type AdminUserSummary = ReturnType<typeof mapProfile> & {
  conversationCount: number;
  messageCount: number;
  lastSeenAt: string | null;
  createdAt: string;
};

type AdminMessageSummary = ReturnType<typeof mapMessage> & {
  conversationTitle: string;
  ownerId: string | null;
  ownerEmail: string;
};

type AdminConversationSummary = {
  id: string;
  title: string;
  scope: 'public' | 'private';
  ownerId: string | null;
  ownerEmail: string;
  description: string;
  messageCount: number;
  lastMessage: string;
  updatedAt: string;
  createdAt: string;
};

type ServiceRow = {
  id: string;
  alias: string;
  name: string;
  provider: string;
  api_key: string;
  base_url: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

type ModelRow = {
  id: string;
  service_id: string;
  alias: string;
  name: string;
  enabled: boolean;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

type RemoteModelOption = {
  id: string;
  alias: string;
  alreadyExists: boolean;
};

type JoinedModel = ModelRow & {
  service: ServiceRow;
};

type AuthenticatedRequest = Request & {
  authUser?: User;
  authProfile?: ProfileRow;
};

type OnlineUserState = {
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  isInvisible?: boolean;
};

type GuestIdentity = {
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  isInvisible?: boolean;
};

type SocketWithAuth = Socket & {
  data: {
    authUser?: User;
    authProfile?: ProfileRow;
    guestIdentity?: GuestIdentity;
  };
};

type RateLimitState = {
  count: number;
  resetAt: number;
};

type DailyQuotaState = {
  count: number;
  dateKey: string;
};

const PROVIDER_DEFAULTS: Record<string, ProviderDefault> = {
  openai: { baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  'openai-response': { baseURL: 'https://api.openai.com/v1', model: 'gpt-4o' },
  gemini: { baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-1.5-flash' },
  anthropic: { baseURL: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-6' },
  'azure-openai': { baseURL: '', model: 'gpt-4o' },
  'new-api': { baseURL: '', model: '' },
  cherryin: { baseURL: '', model: '' },
  ollama: { baseURL: 'http://localhost:11434/v1', model: 'llama3' },
  deepseek: { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
};

const DEFAULT_CORS_ORIGINS = ['http://localhost:3000'];
const ALLOWED_ORIGINS = String(process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const MAX_HTTP_BUFFER_SIZE = Number(process.env.SOCKET_MAX_HTTP_BUFFER_SIZE || 2 * 1024 * 1024);
const JSON_LIMIT = process.env.JSON_LIMIT || '1mb';
const REGISTER_LIMIT_WINDOW_MS = Number(process.env.REGISTER_LIMIT_WINDOW_MS || 10 * 60 * 1000);
const REGISTER_LIMIT_MAX_ATTEMPTS = Number(process.env.REGISTER_LIMIT_MAX_ATTEMPTS || 5);
const REGISTER_LIMIT_HOURLY_WINDOW_MS = Number(process.env.REGISTER_LIMIT_HOURLY_WINDOW_MS || 60 * 60 * 1000);
const REGISTER_LIMIT_HOURLY_MAX_ATTEMPTS = Number(process.env.REGISTER_LIMIT_HOURLY_MAX_ATTEMPTS || 20);
const REGISTER_EMAIL_COOLDOWN_MS = Number(process.env.REGISTER_EMAIL_COOLDOWN_MS || 10 * 60 * 1000);
const GUEST_AI_DAILY_LIMIT = Number(process.env.GUEST_AI_DAILY_LIMIT || 5);
const GUEST_AI_MINUTE_LIMIT = Number(process.env.GUEST_AI_MINUTE_LIMIT || 3);
const USER_AI_DAILY_LIMIT = Number(process.env.USER_AI_DAILY_LIMIT || 200);
const USER_AI_MINUTE_LIMIT = Number(process.env.USER_AI_MINUTE_LIMIT || 20);
const AI_CONCURRENT_LIMIT_PER_ACTOR = Number(process.env.AI_CONCURRENT_LIMIT_PER_ACTOR || 1);
const AI_QUOTA_WINDOW_MS = 60 * 1000;

const DEFAULT_GLOBAL_CONFIG: GlobalConfig = {
  enabled: true,
  systemPrompt: '你是一个专业的AI助手。请注意：你的回复中如果包含敏感词汇也会被自动过滤。',
  temperature: 0.7,
  triggerPrefix: '@惊蛰AI',
  defaultModelAlias: 'ai',
};

class WordFilter {
  private sensitiveWords = ['暴力', '色情', '广告', '诈骗', '黑客'];

  filter(text: string) {
    let result = text;
    this.sensitiveWords.forEach((word) => {
      result = result.replace(new RegExp(word, 'gi'), '***');
    });
    return result;
  }
}

const filter = new WordFilter();
const onlineUsers = new Map<string, OnlineUserState>();
const registerIpWindow = new Map<string, RateLimitState>();
const registerIpHourlyWindow = new Map<string, RateLimitState>();
const registerEmailCooldown = new Map<string, number>();
const aiMinuteQuota = new Map<string, RateLimitState>();
const aiDailyQuota = new Map<string, DailyQuotaState>();
const aiActiveGenerations = new Map<string, number>();
let runtimeAdminToken = '';

function getDateKey(date = new Date()) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getAllowedOrigins() {
  return ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS : DEFAULT_CORS_ORIGINS;
}

function isAllowedOrigin(origin?: string) {
  if (!origin) return true;
  const allowedOrigins = getAllowedOrigins();
  return allowedOrigins.includes('*') || allowedOrigins.includes(origin);
}

function normalizeAlias(alias: string, fallback = 'ai') {
  const normalized = String(alias || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '');
  return normalized || fallback;
}

function normalizeSenderName(name: string) {
  return String(name || '').trim().slice(0, 20);
}

function maskApiKey(apiKey: string) {
  return apiKey ? `***${String(apiKey).slice(-4)}` : '';
}

function isMaskedApiKeyValue(apiKey?: string | null) {
  const normalized = String(apiKey || '').trim();
  return normalized.startsWith('***');
}

function isPlaceholderApiKey(apiKey?: string | null) {
  const normalized = String(apiKey || '').trim();
  return !normalized || normalized === 'your_api_key_here';
}

function getSeedOpenAIModelName() {
  return String(process.env.OPENAI_MODEL || '').trim() || PROVIDER_DEFAULTS.openai.model;
}

function toTimestamp(value?: string | null) {
  return value ? new Date(value).getTime() : Date.now();
}

function createIsoTimestamp(input = Date.now()) {
  return new Date(input).toISOString();
}

function stripLeadingMention(content: string) {
  return String(content || '')
    .trim()
    .replace(/^@[^\s]+\s*/, '')
    .trim();
}

function getConversationPreview(message: { content?: string; attachment?: any }) {
  const content = stripLeadingMention(message?.content || '');
  if (content) return content.slice(0, 60);
  if (message?.attachment?.name) return `[附件] ${message.attachment.name}`;
  return '';
}

function secureTokenEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

function extractBearerToken(req: Request) {
  const authHeader = String(req.header('authorization') || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function getClientIp(req: Request) {
  const forwardedFor = String(req.header('x-forwarded-for') || '')
    .split(',')[0]
    .trim();
  const cfConnectingIp = String(req.header('cf-connecting-ip') || '').trim();
  const ip = forwardedFor || cfConnectingIp || req.ip || req.socket.remoteAddress || 'unknown';
  return ip.replace(/^::ffff:/, '');
}

function getSocketIp(socket: Socket) {
  const forwardedFor = String(socket.handshake.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const cfConnectingIp = String(socket.handshake.headers['cf-connecting-ip'] || '').trim();
  const ip = forwardedFor || cfConnectingIp || socket.handshake.address || 'unknown';
  return ip.replace(/^::ffff:/, '');
}

function bumpWindowCounter(store: Map<string, RateLimitState>, key: string, windowMs: number) {
  const now = Date.now();
  const current = store.get(key);

  if (!current || current.resetAt <= now) {
    const next = { count: 1, resetAt: now + windowMs };
    store.set(key, next);
    return next;
  }

  current.count += 1;
  store.set(key, current);
  return current;
}

function getDailyCounter(store: Map<string, DailyQuotaState>, key: string) {
  const dateKey = getDateKey();
  const current = store.get(key);
  if (!current || current.dateKey !== dateKey) {
    const next = { count: 0, dateKey };
    store.set(key, next);
    return next;
  }
  return current;
}

function incrementDailyCounter(store: Map<string, DailyQuotaState>, key: string) {
  const current = getDailyCounter(store, key);
  current.count += 1;
  store.set(key, current);
  return current;
}

function tryAcquireActiveGenerationSlot(actorKey: string) {
  const current = aiActiveGenerations.get(actorKey) || 0;
  if (current >= AI_CONCURRENT_LIMIT_PER_ACTOR) {
    return false;
  }

  aiActiveGenerations.set(actorKey, current + 1);
  return true;
}

function releaseActiveGenerationSlot(actorKey: string) {
  const current = aiActiveGenerations.get(actorKey) || 0;
  if (current <= 1) {
    aiActiveGenerations.delete(actorKey);
    return;
  }

  aiActiveGenerations.set(actorKey, current - 1);
}

function getConfiguredAdminToken() {
  return runtimeAdminToken;
}

function validateSecurityConfig() {
  const configuredToken = String(process.env.ADMIN_TOKEN || '').trim();
  const isPlaceholder = !configuredToken || configuredToken === 'replace-with-a-long-random-token';
  const isProduction = process.env.NODE_ENV === 'production';

  if (isPlaceholder) {
    if (isProduction) {
      throw new Error('ADMIN_TOKEN 未配置为安全值，已拒绝启动服务');
    }

    runtimeAdminToken = randomUUID();
    console.warn(`ADMIN_TOKEN 未配置，开发环境已生成临时口令: ${runtimeAdminToken}`);
    return;
  }

  runtimeAdminToken = configuredToken;
}

async function ensureProfileForUser(user: User) {
  const fallbackName = normalizeSenderName(
    String(user.user_metadata?.display_name || '').trim() ||
      String(user.email || '').split('@')[0] ||
      '新用户',
  ) || '新用户';

  const { data: existingProfile, error: selectError } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (selectError) {
    throw selectError;
  }

  if (existingProfile) {
    if (existingProfile.email !== String(user.email || '').trim()) {
      const { data: updatedProfile, error: updateError } = await supabaseAdmin
        .from('profiles')
        .update({ email: String(user.email || '').trim() })
        .eq('id', user.id)
        .select('*')
        .single();

      if (updateError || !updatedProfile) {
        throw updateError || new Error('同步用户邮箱失败');
      }

      return updatedProfile as ProfileRow;
    }

    return existingProfile as ProfileRow;
  }

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .insert({
      id: user.id,
      email: String(user.email || '').trim(),
      display_name: fallbackName,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw error || new Error('初始化用户资料失败');
  }

  return data as ProfileRow;
}

async function authenticateAccessToken(token: string) {
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) {
    return null;
  }

  const profile = await ensureProfileForUser(data.user);
  return {
    user: data.user,
    profile,
  };
}

function getProfileAccessError(profile: ProfileRow | undefined | null, mode: 'auth' | 'message') {
  if (!profile) return null;
  if (profile.is_banned) {
    return profile.banned_reason
      ? `账号已被封禁：${profile.banned_reason}`
      : '账号已被封禁，请联系管理员';
  }
  if (mode === 'message' && profile.is_muted) {
    return profile.muted_reason
      ? `你已被禁言：${profile.muted_reason}`
      : '你已被禁言，请联系管理员';
  }
  return null;
}

async function requireUserAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ ok: false, error: '缺少登录凭证' });
      return;
    }

    const auth = await authenticateAccessToken(token);
    if (!auth) {
      res.status(401).json({ ok: false, error: '登录状态已失效' });
      return;
    }

    req.authUser = auth.user;
    req.authProfile = auth.profile;
    const accessError = getProfileAccessError(auth.profile, 'auth');
    if (accessError) {
      res.status(403).json({ ok: false, error: accessError });
      return;
    }
    next();
  } catch (error: any) {
    res.status(401).json({ ok: false, error: error?.message || '鉴权失败' });
  }
}

async function hydrateOptionalUserAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      next();
      return;
    }

    const auth = await authenticateAccessToken(token);
    if (auth) {
      req.authUser = auth.user;
      req.authProfile = auth.profile;
    }
    next();
  } catch {
    next();
  }
}

function createGuestIdentity(input: { guestId?: string; guestName?: string; guestAvatar?: string }) {
  const normalizedName = normalizeSenderName(input.guestName || '') || `游客${Math.floor(1000 + Math.random() * 9000)}`;
  const rawGuestId = String(input.guestId || '').trim();

  return {
    senderId: rawGuestId.startsWith('guest:') ? rawGuestId : `guest:${rawGuestId || randomUUID()}`,
    senderName: normalizedName,
    senderAvatar: String(input.guestAvatar || '').trim(),
    isInvisible: false,
  } satisfies GuestIdentity;
}

async function requireAdminAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const configuredToken = getConfiguredAdminToken();
  const headerToken = String(req.header('x-admin-token') || '').trim();
  if (headerToken && secureTokenEqual(headerToken, configuredToken)) {
    next();
    return;
  }

  const bearerToken = extractBearerToken(req);
  if (bearerToken) {
    try {
      const auth = await authenticateAccessToken(bearerToken);
      if (auth?.profile.role === 'admin') {
        req.authUser = auth.user;
        req.authProfile = auth.profile;
        next();
        return;
      }
    } catch {
      // Fall through to unified unauthorized response.
    }
  }

  if (headerToken || bearerToken) {
    res.status(401).json({ ok: false, error: '未授权的管理请求' });
    return;
  }

  res.status(401).json({ ok: false, error: '未授权的管理请求' });
}

async function ensureBaseData() {
  const lobby = {
    id: 'public-lobby',
    owner_id: null,
    title: '世界大厅',
    scope: 'public',
    description: '方寸之间，惊蛰乍起',
    is_default: true,
  };

  const { error: lobbyError } = await supabaseAdmin
    .from('conversations')
    .upsert(lobby, { onConflict: 'id' });
  if (lobbyError) throw lobbyError;

  const { error: configError } = await supabaseAdmin
    .from('app_settings')
    .upsert({
      key: 'global_ai',
      value: DEFAULT_GLOBAL_CONFIG,
    }, { onConflict: 'key' });
  if (configError) throw configError;

  const [{ data: existingServices, error: existingServicesError }, { data: existingModels, error: existingModelsError }] = await Promise.all([
    supabaseAdmin.from('ai_services').select('*'),
    supabaseAdmin.from('ai_models').select('*'),
  ]);
  if (existingServicesError) throw existingServicesError;
  if (existingModelsError) throw existingModelsError;

  const services = (existingServices || []) as ServiceRow[];
  const models = (existingModels || []) as ModelRow[];
  const bootstrapModelName = getSeedOpenAIModelName();

  if (services.length === 1 && models.length === 1) {
    const [service] = services;
    const [model] = models;
    const looksLikeBootstrapPlaceholder =
      service.alias === 'openai' &&
      service.name === 'OpenAI' &&
      service.provider === 'openai' &&
      model.service_id === service.id &&
      model.alias === DEFAULT_GLOBAL_CONFIG.defaultModelAlias &&
      model.name === bootstrapModelName &&
      isPlaceholderApiKey(service.api_key);

    if (looksLikeBootstrapPlaceholder) {
      const { error: deleteModelError } = await supabaseAdmin
        .from('ai_models')
        .delete()
        .eq('id', model.id);
      if (deleteModelError) throw deleteModelError;

      const { error: deleteServiceError } = await supabaseAdmin
        .from('ai_services')
        .delete()
        .eq('id', service.id);
      if (deleteServiceError) throw deleteServiceError;
    }
  }

  const { count, error: countError } = await supabaseAdmin
    .from('ai_services')
    .select('*', { head: true, count: 'exact' });
  if (countError) throw countError;

  if ((count || 0) > 0) return;

  if (isPlaceholderApiKey(process.env.OPENAI_API_KEY)) {
    return;
  }

  const now = createIsoTimestamp();
  const serviceId = randomUUID();
  const modelId = randomUUID();

  const { error: serviceError } = await supabaseAdmin.from('ai_services').insert({
    id: serviceId,
    alias: 'openai',
    name: 'OpenAI',
    provider: 'openai',
    api_key: String(process.env.OPENAI_API_KEY || ''),
    base_url: String(process.env.OPENAI_BASE_URL || PROVIDER_DEFAULTS.openai.baseURL),
    enabled: true,
    created_at: now,
    updated_at: now,
  });
  if (serviceError) throw serviceError;

  const { error: modelError } = await supabaseAdmin.from('ai_models').insert({
    id: modelId,
    service_id: serviceId,
    alias: DEFAULT_GLOBAL_CONFIG.defaultModelAlias,
    name: bootstrapModelName,
    enabled: true,
    is_default: true,
    created_at: now,
    updated_at: now,
  });
  if (modelError) throw modelError;
}

function isRegisterRateLimited(ip: string, email: string) {
  const shortWindow = bumpWindowCounter(registerIpWindow, ip, REGISTER_LIMIT_WINDOW_MS);
  if (shortWindow.count > REGISTER_LIMIT_MAX_ATTEMPTS) {
    return `注册过于频繁，请在 ${Math.ceil((shortWindow.resetAt - Date.now()) / 60000)} 分钟后重试`;
  }

  const hourlyWindow = bumpWindowCounter(registerIpHourlyWindow, ip, REGISTER_LIMIT_HOURLY_WINDOW_MS);
  if (hourlyWindow.count > REGISTER_LIMIT_HOURLY_MAX_ATTEMPTS) {
    return `当前 IP 注册次数过多，请在 ${Math.ceil((hourlyWindow.resetAt - Date.now()) / 60000)} 分钟后重试`;
  }

  const nextAllowedAt = registerEmailCooldown.get(email) || 0;
  if (nextAllowedAt > Date.now()) {
    return `该邮箱刚刚尝试过注册，请稍后再试`;
  }

  registerEmailCooldown.set(email, Date.now() + REGISTER_EMAIL_COOLDOWN_MS);
  return null;
}

function getAiQuotaDecision(input: { isGuest: boolean; senderKey: string; ip: string }) {
  const minuteLimit = input.isGuest ? GUEST_AI_MINUTE_LIMIT : USER_AI_MINUTE_LIMIT;
  const dailyLimit = input.isGuest ? GUEST_AI_DAILY_LIMIT : USER_AI_DAILY_LIMIT;
  const minuteKey = `${input.senderKey}:minute`;
  const ipMinuteKey = `${input.ip}:minute`;
  const dailyKey = `${input.senderKey}:daily`;

  const actorMinute = bumpWindowCounter(aiMinuteQuota, minuteKey, AI_QUOTA_WINDOW_MS);
  if (actorMinute.count > minuteLimit) {
    return {
      allowed: false,
      reason: input.isGuest ? '游客 AI 调用过于频繁，请稍后再试或登录后继续。' : '你的 AI 调用过于频繁，请稍后再试。',
    };
  }

  if (input.isGuest) {
    const ipMinute = bumpWindowCounter(aiMinuteQuota, ipMinuteKey, AI_QUOTA_WINDOW_MS);
    if (ipMinute.count > minuteLimit) {
      return {
        allowed: false,
        reason: '当前网络下的游客 AI 调用过于频繁，请稍后再试或登录后继续。',
      };
    };
  }

  const actorDaily = getDailyCounter(aiDailyQuota, dailyKey);
  if (actorDaily.count >= dailyLimit) {
    return {
      allowed: false,
      reason: input.isGuest ? '今日游客 AI 次数已用完，请登录后继续。' : '今日 AI 调用额度已用完，请明天再试。',
    };
  }

  incrementDailyCounter(aiDailyQuota, dailyKey);
  return { allowed: true, reason: '' };
}

async function loadGlobalConfig(): Promise<GlobalConfig> {
  const { data, error } = await supabaseAdmin
    .from('app_settings')
    .select('value')
    .eq('key', 'global_ai')
    .maybeSingle();

  if (error) throw error;
  if (!data?.value) return DEFAULT_GLOBAL_CONFIG;

  const merged = {
    ...DEFAULT_GLOBAL_CONFIG,
    ...(data.value as Partial<GlobalConfig>),
  };

  const normalizedTriggerPrefix = String(merged.triggerPrefix || '').trim().toLowerCase();
  if (!normalizedTriggerPrefix || normalizedTriggerPrefix === '@ai' || normalizedTriggerPrefix === 'ai') {
    merged.triggerPrefix = DEFAULT_GLOBAL_CONFIG.triggerPrefix;
  }

  return merged;
}

async function saveGlobalConfig(nextConfig: GlobalConfig) {
  const { error } = await supabaseAdmin
    .from('app_settings')
    .upsert({
      key: 'global_ai',
      value: nextConfig,
    }, { onConflict: 'key' });

  if (error) throw error;
}

async function getServices(maskSecrets = true) {
  const { data, error } = await supabaseAdmin
    .from('ai_services')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;

  return ((data || []) as ServiceRow[]).map((service) => ({
    ...service,
    api_key: maskSecrets ? maskApiKey(service.api_key || '') : service.api_key,
  }));
}

async function getModels() {
  const { data, error } = await supabaseAdmin
    .from('ai_models')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []) as ModelRow[];
}

async function getServiceModelRows(serviceId: string) {
  const { data, error } = await supabaseAdmin
    .from('ai_models')
    .select('*')
    .eq('service_id', serviceId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []) as ModelRow[];
}

function extractRemoteModelNames(models: any) {
  const items = Array.isArray(models?.data) ? models.data : [];
  return items
    .map((item: any) => String(item?.id || '').trim())
    .filter(Boolean);
}

function buildRemoteModelOptions(remoteNames: string[], existingRows: ModelRow[]) {
  const existingByName = new Set(existingRows.map((model) => String(model.name || '').toLowerCase()));
  return remoteNames.map((name) => ({
    id: name,
    alias: normalizeAlias(name, `model-${Date.now()}`),
    alreadyExists: existingByName.has(name.toLowerCase()),
  })) satisfies RemoteModelOption[];
}

async function listServicesWithModels(maskSecrets = true) {
  const [services, models] = await Promise.all([
    getServices(maskSecrets),
    getModels(),
  ]);

  return services.map((service) => ({
    ...service,
    enabled: !!service.enabled,
    models: models
      .filter((model) => model.service_id === service.id)
      .map((model) => ({
        ...model,
        enabled: !!model.enabled,
        isDefault: !!model.is_default,
      })),
  }));
}

async function getAdminPayload() {
  const global = await loadGlobalConfig();
  const services = await listServicesWithModels(true);

  return {
    global,
    services: services.map((service: any) => ({
      ...service,
      apiKey: service.api_key,
      baseURL: service.base_url,
      models: service.models.map((model: any) => ({
        id: model.id,
        serviceId: model.service_id,
        alias: model.alias,
        name: model.name,
        enabled: model.enabled,
        isDefault: model.isDefault,
      })),
    })),
  };
}

function createOpenAICompatibleClient(service: ServiceRow) {
  if (!String(service.api_key || '').trim()) {
    throw new Error('请先填写 API 密钥，再执行检测');
  }
  return new OpenAI({
    apiKey: service.api_key,
    baseURL: service.base_url || 'https://api.openai.com/v1',
  });
}

function mergeServiceDraft(current: ServiceRow, body: any): ServiceRow {
  const nextApiKey = String(body?.apiKey ?? '').trim();
  return {
    ...current,
    alias: normalizeAlias(body?.alias ?? current.alias, current.alias),
    name: String(body?.name ?? current.name).trim(),
    provider: String(body?.provider ?? current.provider).trim(),
    api_key: nextApiKey && !isMaskedApiKeyValue(nextApiKey) ? nextApiKey : current.api_key,
    base_url: String(body?.baseURL ?? current.base_url ?? '').trim(),
    enabled: body?.enabled !== undefined ? body.enabled !== false : current.enabled,
    updated_at: current.updated_at,
  };
}

async function getServiceById(id: string) {
  const { data, error } = await supabaseAdmin
    .from('ai_services')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return (data as ServiceRow | null) || null;
}

async function getModelById(id: string) {
  const { data, error } = await supabaseAdmin
    .from('ai_models')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return (data as ModelRow | null) || null;
}

async function getJoinedModel(model: ModelRow | null) {
  if (!model) return null;
  const service = await getServiceById(model.service_id);
  if (!service) return null;
  return {
    ...model,
    service,
  } as JoinedModel;
}

async function getFirstEnabledModel() {
  const models = await getModels();

  for (const model of models) {
    if (!model.enabled) continue;
    const joined = await getJoinedModel(model);
    if (joined && joined.service.enabled) {
      return joined;
    }
  }

  return null;
}

async function getStoredDefaultModel() {
  const { data, error } = await supabaseAdmin
    .from('ai_models')
    .select('*')
    .eq('is_default', true)
    .maybeSingle();
  if (error) throw error;
  return (data as ModelRow | null) || null;
}

async function getDefaultModel(configOverride?: GlobalConfig | null) {
  const config = configOverride || await loadGlobalConfig();
  const configuredAlias = normalizeAlias(config.defaultModelAlias || DEFAULT_GLOBAL_CONFIG.defaultModelAlias, '');

  if (configuredAlias) {
    const configured = await getEnabledModelByAlias(configuredAlias);
    if (configured) return configured;
  }

  const storedDefault = await getJoinedModel(await getStoredDefaultModel());
  if (storedDefault && storedDefault.enabled && storedDefault.service.enabled) {
    return storedDefault;
  }

  const fallback = await getFirstEnabledModel();
  if (!fallback) {
    return null;
  }

  if (configuredAlias !== fallback.alias) {
    await saveGlobalConfig({
      ...config,
      defaultModelAlias: fallback.alias,
    });
  }

  if (!storedDefault || storedDefault.id !== fallback.id) {
    await syncDefaultModelSelection(fallback.alias);
  }

  return fallback;
}

async function getEnabledModelByAlias(alias: string) {
  const { data, error } = await supabaseAdmin
    .from('ai_models')
    .select('*')
    .eq('alias', alias)
    .eq('enabled', true)
    .maybeSingle();
  if (error) throw error;

  const joined = await getJoinedModel((data as ModelRow | null) || null);
  if (!joined || !joined.service.enabled) return null;
  return joined;
}

async function clearDefaultModels() {
  const { error } = await supabaseAdmin
    .from('ai_models')
    .update({ is_default: false })
    .eq('is_default', true);
  if (error) throw error;
}

async function syncDefaultModelSelection(defaultAlias: string) {
  const nextAlias = normalizeAlias(defaultAlias, '');
  if (!nextAlias) return null;

  const model = await getEnabledModelByAlias(nextAlias);
  if (!model) return null;

  await clearDefaultModels();

  const { error } = await supabaseAdmin
    .from('ai_models')
    .update({
      is_default: true,
      updated_at: createIsoTimestamp(),
    })
    .eq('id', model.id);
  if (error) throw error;

  return model;
}

async function chooseFallbackDefaultModel(excludedModelId?: string) {
  const models = await getModels();
  const candidates = models.filter((model) => model.id !== excludedModelId);
  if (candidates.length === 0) {
    const config = await loadGlobalConfig();
    await saveGlobalConfig({
      ...config,
      defaultModelAlias: DEFAULT_GLOBAL_CONFIG.defaultModelAlias,
    });
    return null;
  }

  const nextDefault = candidates.find((model) => !!model.enabled) || candidates[0];
  await clearDefaultModels();

  const { error } = await supabaseAdmin
    .from('ai_models')
    .update({
      alias: nextDefault.alias,
      name: nextDefault.name,
      enabled: nextDefault.enabled,
      is_default: true,
      updated_at: createIsoTimestamp(),
    })
    .eq('id', nextDefault.id);
  if (error) throw error;

  const config = await loadGlobalConfig();
  await saveGlobalConfig({
    ...config,
    defaultModelAlias: nextDefault.alias,
  });

  return nextDefault;
}

function mapProfile(profile: ProfileRow) {
  return {
    id: profile.id,
    email: profile.email,
    displayName: profile.display_name,
    avatarUrl: profile.avatar_url,
    role: profile.role,
    isInvisible: profile.is_invisible,
    isBanned: !!profile.is_banned,
    bannedReason: profile.banned_reason || '',
    isMuted: !!profile.is_muted,
    mutedReason: profile.muted_reason || '',
  };
}

function mapMessage(row: MessageRow) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    conversationScope: row.conversation_scope,
    senderId: row.sender_user_id || undefined,
    senderType: row.sender_type,
    senderName: row.sender_name,
    senderAvatar: row.sender_avatar || '',
    content: row.content,
    timestamp: toTimestamp(row.created_at),
    isStreaming: !!row.is_streaming,
    attachment: row.attachment || undefined,
  };
}

async function getAdminUsers(search = '') {
  let query = supabaseAdmin
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: false });

  const keyword = String(search || '').trim();
  if (keyword) {
    query = query.or(`email.ilike.%${keyword}%,display_name.ilike.%${keyword}%`);
  }

  const { data, error } = await query;
  if (error) throw error;

  const profiles = (data || []) as ProfileRow[];
  const userIds = profiles.map((profile) => profile.id);

  let conversations: ConversationRow[] = [];
  let messages: MessageRow[] = [];

  if (userIds.length > 0) {
    const [{ data: conversationsData, error: conversationsError }, { data: messagesData, error: messagesError }] = await Promise.all([
      supabaseAdmin
        .from('conversations')
        .select('*')
        .in('owner_id', userIds),
      supabaseAdmin
        .from('messages')
        .select('*')
        .in('sender_user_id', userIds),
    ]);

    if (conversationsError) throw conversationsError;
    if (messagesError) throw messagesError;

    conversations = (conversationsData || []) as ConversationRow[];
    messages = (messagesData || []) as MessageRow[];
  }

  return profiles.map((profile) => {
    const userMessages = messages.filter((message) => message.sender_user_id === profile.id);
    return {
      ...mapProfile(profile),
      conversationCount: conversations.filter((conversation) => conversation.owner_id === profile.id).length,
      messageCount: userMessages.length,
      lastSeenAt: userMessages[userMessages.length - 1]?.created_at || null,
      createdAt: profile.created_at,
    } satisfies AdminUserSummary;
  });
}

async function updateAdminUser(
  userId: string,
  patch: Partial<Pick<ProfileRow, 'role' | 'is_invisible' | 'display_name' | 'is_banned' | 'banned_reason' | 'is_muted' | 'muted_reason'>>,
  currentProfile?: Partial<ProfileRow> | null,
) {
  const nextPatch: Record<string, any> = {};
  const supportsBanFields = !!currentProfile && 'is_banned' in currentProfile && 'banned_reason' in currentProfile;
  const supportsMuteFields = !!currentProfile && 'is_muted' in currentProfile && 'muted_reason' in currentProfile;

  if (patch.role) {
    nextPatch.role = patch.role;
  }
  if (typeof patch.is_invisible === 'boolean') {
    nextPatch.is_invisible = patch.is_invisible;
  }
  if (typeof patch.display_name === 'string') {
    nextPatch.display_name = normalizeSenderName(patch.display_name) || '新用户';
  }
  if (supportsBanFields && typeof patch.is_banned === 'boolean') {
    nextPatch.is_banned = patch.is_banned;
  }
  if (supportsBanFields && typeof patch.banned_reason === 'string') {
    nextPatch.banned_reason = patch.banned_reason.trim();
  }
  if (supportsMuteFields && typeof patch.is_muted === 'boolean') {
    nextPatch.is_muted = patch.is_muted;
  }
  if (supportsMuteFields && typeof patch.muted_reason === 'string') {
    nextPatch.muted_reason = patch.muted_reason.trim();
  }

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .update({
      ...nextPatch,
      updated_at: createIsoTimestamp(),
    })
    .eq('id', userId)
    .select('*')
    .single();

  if (error || !data) throw error || new Error('更新用户失败');
  return data as ProfileRow;
}

async function getAdminMessages(filters: {
  search?: string;
  scope?: 'public' | 'private' | 'all';
  senderType?: 'user' | 'ai' | 'system' | 'all';
}) {
  let query = supabaseAdmin
    .from('messages')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (filters.scope && filters.scope !== 'all') {
    query = query.eq('conversation_scope', filters.scope);
  }
  if (filters.senderType && filters.senderType !== 'all') {
    query = query.eq('sender_type', filters.senderType);
  }
  if (filters.search?.trim()) {
    query = query.ilike('content', `%${filters.search.trim()}%`);
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data || []) as MessageRow[];
  const conversationIds = [...new Set(rows.map((row) => row.conversation_id))];
  const ownerIds = [...new Set(rows.map((row) => row.sender_user_id).filter(Boolean) as string[])];

  let conversations: ConversationRow[] = [];
  let owners: ProfileRow[] = [];

  if (conversationIds.length > 0) {
    const { data: conversationRows, error: conversationError } = await supabaseAdmin
      .from('conversations')
      .select('*')
      .in('id', conversationIds);
    if (conversationError) throw conversationError;
    conversations = (conversationRows || []) as ConversationRow[];
  }

  const allOwnerIds = [...new Set([
    ...ownerIds,
    ...conversations.map((conversation) => conversation.owner_id).filter(Boolean) as string[],
  ])];

  if (allOwnerIds.length > 0) {
    const { data: ownerRows, error: ownerError } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .in('id', allOwnerIds);
    if (ownerError) throw ownerError;
    owners = (ownerRows || []) as ProfileRow[];
  }

  const conversationMap = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  const ownerMap = new Map(owners.map((owner) => [owner.id, owner]));

  return rows.map((row) => {
    const conversation = conversationMap.get(row.conversation_id);
    const owner = conversation?.owner_id ? ownerMap.get(conversation.owner_id) : undefined;
    return {
      ...mapMessage(row),
      conversationTitle: conversation?.title || (row.conversation_scope === 'public' ? '世界大厅' : '私有会话'),
      ownerId: conversation?.owner_id || null,
      ownerEmail: owner?.email || '',
    } satisfies AdminMessageSummary;
  });
}

async function updateAdminMessage(messageId: string, content: string) {
  const { data, error } = await supabaseAdmin
    .from('messages')
    .update({
      content: filter.filter(String(content || '')),
      is_streaming: false,
    })
    .eq('id', messageId)
    .select('*')
    .single();

  if (error || !data) throw error || new Error('更新消息失败');
  return data as MessageRow;
}

async function deleteAdminMessage(messageId: string) {
  const { data, error } = await supabaseAdmin
    .from('messages')
    .delete()
    .eq('id', messageId)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  return (data as MessageRow | null) || null;
}

async function bulkDeleteAdminMessages(messageIds: string[]) {
  if (messageIds.length === 0) return 0;
  const { data, error } = await supabaseAdmin
    .from('messages')
    .delete()
    .in('id', messageIds)
    .select('id');
  if (error) throw error;
  return (data || []).length;
}

async function clearPublicLobbyMessages() {
  const { data, error } = await supabaseAdmin
    .from('messages')
    .delete()
    .eq('conversation_id', 'public-lobby')
    .select('id');
  if (error) throw error;

  await touchConversation('public-lobby');
  return (data || []).length;
}

async function getAdminConversationAudits(filters: {
  search?: string;
  scope?: 'public' | 'private' | 'all';
}) {
  let query = supabaseAdmin
    .from('conversations')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(100);

  if (filters.scope && filters.scope !== 'all') {
    query = query.eq('scope', filters.scope);
  }
  if (filters.search?.trim()) {
    const keyword = filters.search.trim();
    query = query.or(`title.ilike.%${keyword}%,description.ilike.%${keyword}%`);
  }

  const { data, error } = await query;
  if (error) throw error;

  const conversations = (data || []) as ConversationRow[];
  const conversationIds = conversations.map((conversation) => conversation.id);
  const ownerIds = [...new Set(conversations.map((conversation) => conversation.owner_id).filter(Boolean) as string[])];

  let messages: MessageRow[] = [];
  let owners: ProfileRow[] = [];

  if (conversationIds.length > 0) {
    const { data: messageRows, error: messageError } = await supabaseAdmin
      .from('messages')
      .select('*')
      .in('conversation_id', conversationIds)
      .order('created_at', { ascending: true });
    if (messageError) throw messageError;
    messages = (messageRows || []) as MessageRow[];
  }

  if (ownerIds.length > 0) {
    const { data: ownerRows, error: ownerError } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .in('id', ownerIds);
    if (ownerError) throw ownerError;
    owners = (ownerRows || []) as ProfileRow[];
  }

  const ownerMap = new Map(owners.map((owner) => [owner.id, owner]));

  return conversations.map((conversation) => {
    const conversationMessages = messages.filter((message) => message.conversation_id === conversation.id);
    const lastMessage = conversationMessages[conversationMessages.length - 1];
    const owner = conversation.owner_id ? ownerMap.get(conversation.owner_id) : undefined;
    return {
      id: conversation.id,
      title: conversation.title,
      scope: conversation.scope,
      ownerId: conversation.owner_id,
      ownerEmail: owner?.email || '',
      description: conversation.description || '',
      messageCount: conversationMessages.length,
      lastMessage: getConversationPreview(lastMessage || {}),
      updatedAt: conversation.updated_at,
      createdAt: conversation.created_at,
    } satisfies AdminConversationSummary;
  });
}

async function getAdminConversationAuditDetail(conversationId: string) {
  const conversation = await getConversationById(conversationId);
  if (!conversation) return null;

  let ownerEmail = '';
  if (conversation.owner_id) {
    const { data: ownerRow, error: ownerError } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', conversation.owner_id)
      .maybeSingle();
    if (ownerError) throw ownerError;
    ownerEmail = (ownerRow as ProfileRow | null)?.email || '';
  }

  const messageRows = await getConversationMessages(conversationId);
  return {
    conversation: {
      id: conversation.id,
      title: conversation.title,
      scope: conversation.scope,
      ownerId: conversation.owner_id,
      ownerEmail,
      description: conversation.description || '',
      messageCount: messageRows.length,
      lastMessage: getConversationPreview(messageRows[messageRows.length - 1] || {}),
      updatedAt: conversation.updated_at,
      createdAt: conversation.created_at,
    } satisfies AdminConversationSummary,
    messages: messageRows.map(mapMessage),
  };
}

async function getConversationById(conversationId: string) {
  const { data, error } = await supabaseAdmin
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (error) throw error;
  return (data as ConversationRow | null) || null;
}

async function getProfileById(profileId: string) {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', profileId)
    .maybeSingle();
  if (error) throw error;
  return (data as ProfileRow | null) || null;
}

async function getConversationMessages(conversationId: string) {
  const { data, error } = await supabaseAdmin
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []) as MessageRow[];
}

function getConversationTitle(conversation: ConversationRow, messages: ReturnType<typeof mapMessage>[]) {
  if (conversation.title) return String(conversation.title);

  const source =
    messages.find((message) => message.senderType === 'user' && (stripLeadingMention(message.content) || message.attachment?.name)) ||
    messages.find((message) => getConversationPreview(message));

  if (!source) return conversation.scope === 'public' ? '世界大厅' : '新建对话';
  return (stripLeadingMention(source.content) || source.attachment?.name || '新建对话').slice(0, 30);
}

function getVisibleOnlineUsers() {
  const deduped = new Map<string, OnlineUserState>();

  for (const user of onlineUsers.values()) {
    if (!user.senderId || user.isInvisible) continue;
    deduped.set(user.senderId, user);
  }

  return Array.from(deduped.values());
}

function buildConversationRecord(conversation: ConversationRow, rows: MessageRow[]) {
  const messages = rows.map(mapMessage);
  const latestMessage = [...messages].reverse().find((message) => getConversationPreview(message)) || messages[messages.length - 1];

  return {
    id: conversation.id,
    title: getConversationTitle(conversation, messages),
    scope: conversation.scope,
    description: conversation.description || '',
    lastMessage: getConversationPreview(latestMessage || {}),
    timestamp: latestMessage?.timestamp || toTimestamp(conversation.updated_at) || toTimestamp(conversation.created_at),
    messageCount: messages.length,
    readOnly: false,
    onlineCount: conversation.scope === 'public' ? getVisibleOnlineUsers().length : undefined,
    isDefault: !!conversation.is_default,
  };
}

async function getConversationOverview(ownerId?: string | null) {
  const publicConversation = await getConversationById('public-lobby');
  if (!publicConversation) {
    throw new Error('公共大厅不存在');
  }

  const publicMessages = await getConversationMessages('public-lobby');
  const privateConversations = [];

  if (ownerId) {
    const { data: privateRows, error } = await supabaseAdmin
      .from('conversations')
      .select('*')
      .eq('scope', 'private')
      .eq('owner_id', ownerId)
      .order('updated_at', { ascending: false });
    if (error) throw error;

    const conversations = (privateRows || []) as ConversationRow[];
    const conversationIds = conversations.map((conversation) => conversation.id);
    const messagesByConversation = new Map<string, MessageRow[]>();

    if (conversationIds.length) {
      const { data: messageRows, error: messageError } = await supabaseAdmin
        .from('messages')
        .select('*')
        .in('conversation_id', conversationIds)
        .order('created_at', { ascending: true });
      if (messageError) throw messageError;

      for (const row of (messageRows || []) as MessageRow[]) {
        const existing = messagesByConversation.get(row.conversation_id) || [];
        existing.push(row);
        messagesByConversation.set(row.conversation_id, existing);
      }
    }

    for (const conversation of conversations) {
      privateConversations.push(
        buildConversationRecord(conversation, messagesByConversation.get(conversation.id) || []),
      );
    }
  }

  return {
    publicConversation: buildConversationRecord(publicConversation, publicMessages),
    publicMessages: publicMessages.map(mapMessage),
    privateConversations,
  };
}

async function getConversationDetail(conversationId: string, ownerId?: string | null) {
  const conversation = await getConversationById(conversationId);
  if (!conversation) return null;
  if (conversation.scope === 'private' && conversation.owner_id !== ownerId) return null;

  const messages = await getConversationMessages(conversationId);

  return {
    conversation: buildConversationRecord(conversation, messages),
    messages: messages.map(mapMessage),
  };
}

async function createPrivateConversation(ownerId: string, rawTitle?: string) {
  const { count, error: countError } = await supabaseAdmin
    .from('conversations')
    .select('*', { head: true, count: 'exact' })
    .eq('scope', 'private')
    .eq('owner_id', ownerId);
  if (countError) throw countError;

  const conversation = {
    id: randomUUID(),
    owner_id: ownerId,
    title: String(rawTitle || '').trim() || `新建对话 ${Number(count || 0) + 1}`,
    scope: 'private' as const,
    description: '只有你和 AI 可见的专属对话。',
    is_default: false,
    created_at: createIsoTimestamp(),
    updated_at: createIsoTimestamp(),
  };

  const { data, error } = await supabaseAdmin
    .from('conversations')
    .insert(conversation)
    .select('*')
    .single();
  if (error || !data) throw error || new Error('创建会话失败');

  return buildConversationRecord(data as ConversationRow, []);
}

async function clearPrivateConversations(ownerId: string) {
  const { data: conversations, error: conversationsError } = await supabaseAdmin
    .from('conversations')
    .select('id')
    .eq('scope', 'private')
    .eq('owner_id', ownerId);
  if (conversationsError) throw conversationsError;

  const conversationIds = (conversations || []).map((conversation: any) => String(conversation.id));
  if (conversationIds.length > 0) {
    const { error: messagesError } = await supabaseAdmin
      .from('messages')
      .delete()
      .in('conversation_id', conversationIds);
    if (messagesError) throw messagesError;
  }

  const { error } = await supabaseAdmin
    .from('conversations')
    .delete()
    .eq('scope', 'private')
    .eq('owner_id', ownerId);
  if (error) throw error;
}

async function touchConversation(conversationId: string) {
  const { error } = await supabaseAdmin
    .from('conversations')
    .update({ updated_at: createIsoTimestamp() })
    .eq('id', conversationId);
  if (error) throw error;
}

async function saveMessage(message: {
  id: string;
  conversationId: string;
  conversationScope: 'public' | 'private';
  senderId?: string;
  senderType: 'user' | 'ai' | 'system';
  senderName: string;
  senderAvatar?: string;
  content: string;
  timestamp: number;
  isStreaming: boolean;
  attachment?: any;
}) {
  const row = {
    id: message.id,
    conversation_id: message.conversationId,
    conversation_scope: message.conversationScope,
    sender_user_id:
      message.senderType === 'user' && message.senderId && !String(message.senderId).startsWith('guest:')
        ? message.senderId
        : null,
    sender_type: message.senderType,
    sender_name: message.senderName,
    sender_avatar: message.senderAvatar || '',
    content: message.content,
    attachment: message.attachment || null,
    is_streaming: message.isStreaming,
    created_at: createIsoTimestamp(message.timestamp),
  };

  const { error } = await supabaseAdmin.from('messages').insert(row);
  if (error) throw error;
}

async function overwriteMessage(message: {
  id: string;
  content: string;
  senderName: string;
  senderAvatar?: string;
  timestamp: number;
  isStreaming: boolean;
  attachment?: any;
}) {
  const { error } = await supabaseAdmin
    .from('messages')
    .update({
      content: message.content,
      sender_name: message.senderName,
      sender_avatar: message.senderAvatar || '',
      attachment: message.attachment || null,
      is_streaming: message.isStreaming,
      created_at: createIsoTimestamp(message.timestamp),
    })
    .eq('id', message.id);
  if (error) throw error;
}

async function buildPublicAiMessages(conversationId: string) {
  const recentMessages = (await getConversationMessages(conversationId))
    .map(mapMessage)
    .filter((message) => message.senderType === 'user' || message.senderType === 'ai')
    .slice(-12);

  return recentMessages
    .map((message) => {
      if (message.senderType === 'ai') {
        return {
          role: 'assistant' as const,
          content: message.content,
        };
      }

      return {
        role: 'user' as const,
        content: stripLeadingMention(message.content),
      };
    })
    .filter((message) => message.content);
}

async function buildPrivateAiMessages(conversationId: string, stopBeforeMessageId?: string) {
  const messages = (await getConversationMessages(conversationId))
    .map(mapMessage)
    .filter((message) => message.senderType === 'user' || message.senderType === 'ai');

  const stopIndex = stopBeforeMessageId
    ? messages.findIndex((message) => message.id === stopBeforeMessageId)
    : -1;
  const relevantMessages = stopIndex >= 0 ? messages.slice(0, stopIndex) : messages;

  return relevantMessages
    .map((message) => ({
      role: message.senderType === 'ai' ? ('assistant' as const) : ('user' as const),
      content: message.content,
    }))
    .filter((message) => message.content);
}

async function resolveMentionedModel(rawContent: string) {
  const mention = String(rawContent || '').match(/^@([^\s]+)/);
  if (!mention) return null;

  const config = await loadGlobalConfig();
  const rawToken = String(mention[1] || '').trim();
  const token = rawToken.toLowerCase();
  const alias = normalizeAlias(mention[1], '');
  const normalizedTriggerToken = normalizeAlias(config.triggerPrefix || DEFAULT_GLOBAL_CONFIG.triggerPrefix, '');
  const rawTriggerToken = String(config.triggerPrefix || DEFAULT_GLOBAL_CONFIG.triggerPrefix)
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  const defaultTokens = new Set([
    normalizedTriggerToken,
    rawTriggerToken,
    'ai',
    'ai助手',
    '星灵',
    '惊蛰',
    '惊蛰ai',
  ]);

  if (defaultTokens.has(token) || (alias && defaultTokens.has(alias))) {
    return getDefaultModel(config);
  }

  if (!alias) return null;
  return getEnabledModelByAlias(alias);
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true');
app.use(cors({
  origin(origin, callback) {
    callback(null, isAllowedOrigin(origin));
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Admin-Token'],
}));
app.use(express.json({ limit: JSON_LIMIT }));

app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/me', requireUserAuth, async (req: AuthenticatedRequest, res) => {
  res.json({
    ok: true,
    user: {
      id: req.authUser!.id,
      email: req.authUser!.email || '',
    },
    profile: mapProfile(req.authProfile!),
  });
});

app.get('/api/conversations', hydrateOptionalUserAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await getConversationOverview(req.authUser?.id));
  } catch (error: any) {
    res.status(500).json({ ok: false, error: error?.message || '加载会话失败' });
  }
});

app.get('/api/conversations/:id', hydrateOptionalUserAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const detail = await getConversationDetail(String(req.params.id || '').trim(), req.authUser?.id);
    if (!detail) {
      res.status(404).json({ ok: false, error: '会话不存在' });
      return;
    }
    res.json(detail);
  } catch (error: any) {
    res.status(500).json({ ok: false, error: error?.message || '加载会话详情失败' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const displayName = normalizeSenderName(String(req.body?.displayName || '').trim())
      || email.split('@')[0]
      || '新用户';

    if (!email || !email.includes('@')) {
      res.status(400).json({ ok: false, error: '请输入有效的邮箱地址' });
      return;
    }

    if (password.length < 6) {
      res.status(400).json({ ok: false, error: '密码至少需要 6 位' });
      return;
    }

    const limitedReason = isRegisterRateLimited(clientIp, email);
    if (limitedReason) {
      res.status(429).json({ ok: false, error: limitedReason });
      return;
    }

    const { error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        display_name: displayName,
      },
    });

    if (error) {
      throw error;
    }

    res.json({ ok: true });
  } catch (error: any) {
    const message = String(error?.message || '注册失败，请稍后重试');
    const normalizedMessage =
      message.includes('already') || message.includes('already been registered')
        ? '该邮箱已被注册'
        : message;

    res.status(400).json({ ok: false, error: normalizedMessage });
  }
});

app.post('/api/conversations', requireUserAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const conversation = await createPrivateConversation(req.authUser!.id, String(req.body?.title || '').trim());
    res.json({ ok: true, conversation, messages: [] });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '创建私聊会话失败' });
  }
});

app.delete('/api/conversations/private', requireUserAuth, async (req: AuthenticatedRequest, res) => {
  try {
    await clearPrivateConversations(req.authUser!.id);
    res.json({ ok: true });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '清空私聊会话失败' });
  }
});

app.delete('/api/conversations/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const conversationId = String(req.params.id || '').trim();
    const conversation = await getConversationById(conversationId);
    if (!conversation || conversation.scope !== 'private' || conversation.owner_id !== req.authUser!.id) {
      res.status(404).json({ ok: false, error: '私聊会话不存在' });
      return;
    }

    const { error: messageError } = await supabaseAdmin
      .from('messages')
      .delete()
      .eq('conversation_id', conversationId);
    if (messageError) throw messageError;

    const { error: conversationError } = await supabaseAdmin
      .from('conversations')
      .delete()
      .eq('id', conversationId)
      .eq('owner_id', req.authUser!.id);
    if (conversationError) throw conversationError;

    res.json({ ok: true });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '删除私聊会话失败' });
  }
});

app.use('/api/admin', requireAdminAuth);

app.get('/api/admin/config', async (_req, res) => {
  try {
    res.json(await getAdminPayload());
  } catch (error: any) {
    res.status(500).json({ ok: false, error: error?.message || '加载配置失败' });
  }
});

app.get('/api/admin/providers', (_req, res) => {
  res.json(PROVIDER_DEFAULTS);
});

app.put('/api/admin/config', async (req, res) => {
  try {
    const current = await loadGlobalConfig();
    const body = req.body || {};
    const next = {
      enabled: !!body.enabled,
      systemPrompt: String(body.systemPrompt ?? current.systemPrompt),
      temperature: Number(body.temperature ?? current.temperature),
      triggerPrefix: String(body.triggerPrefix ?? current.triggerPrefix),
      defaultModelAlias: normalizeAlias(body.defaultModelAlias ?? current.defaultModelAlias, current.defaultModelAlias),
    };
    await saveGlobalConfig(next);
    await syncDefaultModelSelection(next.defaultModelAlias);
    res.json({ ok: true, data: await getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '保存全局设置失败' });
  }
});

app.post('/api/admin/services', async (req, res) => {
  try {
    const body = req.body || {};
    const now = createIsoTimestamp();
    const service = {
      id: randomUUID(),
      alias: normalizeAlias(body.alias || body.name || body.provider || 'service', 'service'),
      name: String(body.name || body.provider || '新服务').trim(),
      provider: String(body.provider || 'openai').trim(),
      api_key: String(body.apiKey || '').trim(),
      base_url: String(body.baseURL || '').trim(),
      enabled: body.enabled !== false,
      created_at: now,
      updated_at: now,
    };

    const { error } = await supabaseAdmin.from('ai_services').insert(service);
    if (error) throw error;
    res.json({ ok: true, serviceId: service.id, data: await getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '创建服务失败' });
  }
});

app.put('/api/admin/services/:id', async (req, res) => {
  try {
    const current = await getServiceById(req.params.id);
    if (!current) {
      res.status(404).json({ ok: false, error: '服务不存在' });
      return;
    }

    const body = req.body || {};
    const next = {
      alias: normalizeAlias(body.alias ?? current.alias, current.alias),
      name: String(body.name ?? current.name).trim(),
      provider: String(body.provider ?? current.provider).trim(),
      api_key: body.apiKey && !isMaskedApiKeyValue(body.apiKey) ? String(body.apiKey) : current.api_key,
      base_url: String(body.baseURL ?? current.base_url).trim(),
      enabled: body.enabled !== false,
      updated_at: createIsoTimestamp(),
    };

    const { error } = await supabaseAdmin
      .from('ai_services')
      .update(next)
      .eq('id', current.id);
    if (error) throw error;

    res.json({ ok: true, data: await getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '更新服务失败' });
  }
});

app.post('/api/admin/services/:id/check', async (req, res) => {
  try {
    const service = await getServiceById(req.params.id);
    if (!service) {
      res.status(404).json({ ok: false, error: '服务不存在' });
      return;
    }

    const draftService = mergeServiceDraft(service, req.body || {});
    const client = createOpenAICompatibleClient(draftService);
    const models = await client.models.list();

    res.json({
      ok: true,
      modelCount: Array.isArray(models.data) ? models.data.length : 0,
      sampleModels: Array.isArray(models.data) ? models.data.slice(0, 5).map((item: any) => item.id) : [],
    });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '检测失败' });
  }
});

app.post('/api/admin/services/:id/load-models', async (req, res) => {
  try {
    const service = await getServiceById(req.params.id);
    if (!service) {
      res.status(404).json({ ok: false, error: '服务不存在' });
      return;
    }

    const draftService = mergeServiceDraft(service, req.body || {});
    const client = createOpenAICompatibleClient(draftService);
    const models = await client.models.list();
    const remoteNames = extractRemoteModelNames(models);
    const existingRows = await getServiceModelRows(service.id);
    const remoteOptions = buildRemoteModelOptions(remoteNames, existingRows);
    const selectedNames: string[] = Array.isArray(req.body?.modelIds)
      ? req.body.modelIds.map((item: any) => String(item || '').trim()).filter(Boolean)
      : [];

    if (selectedNames.length === 0) {
      res.json({
        ok: true,
        models: remoteOptions,
      });
      return;
    }

    const requestedNameSet = new Set(selectedNames.map((name) => name.toLowerCase()));
    const selectedRemoteNames = remoteOptions
      .map((item) => item.id)
      .filter((name) => requestedNameSet.has(name.toLowerCase()));
    const existingByName = new Set(existingRows.map((model) => String(model.name || '').toLowerCase()));

    const now = createIsoTimestamp();
    const inserts = selectedRemoteNames
      .filter((name) => !existingByName.has(name.toLowerCase()))
      .map((name) => ({
        id: randomUUID(),
        service_id: service.id,
        alias: normalizeAlias(name, `model-${Date.now()}`),
        name,
        enabled: true,
        is_default: false,
        created_at: now,
        updated_at: now,
      }));

    if (inserts.length > 0) {
      const { error } = await supabaseAdmin.from('ai_models').insert(inserts);
      if (error) throw error;
    }

    res.json({
      ok: true,
      data: await getAdminPayload(),
      loaded: inserts.length,
      skipped: selectedRemoteNames.length - inserts.length,
    });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '加载模型失败' });
  }
});

app.post('/api/admin/models', async (req, res) => {
  try {
    const body = req.body || {};
    const serviceId = String(body.serviceId || '').trim();
    const service = await getServiceById(serviceId);
    if (!service) {
      res.status(404).json({ ok: false, error: '服务不存在' });
      return;
    }

    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ ok: false, error: '模型名称不能为空' });
      return;
    }

    if (body.isDefault) {
      await clearDefaultModels();
      const config = await loadGlobalConfig();
      await saveGlobalConfig({
        ...config,
        defaultModelAlias: normalizeAlias(body.alias || name, 'ai'),
      });
    }

    const now = createIsoTimestamp();
    const { error } = await supabaseAdmin.from('ai_models').insert({
      id: randomUUID(),
      service_id: serviceId,
      alias: normalizeAlias(body.alias || name, 'ai'),
      name,
      enabled: body.enabled !== false,
      is_default: !!body.isDefault,
      created_at: now,
      updated_at: now,
    });
    if (error) throw error;

    res.json({ ok: true, data: await getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '添加模型失败' });
  }
});

app.put('/api/admin/models/:id', async (req, res) => {
  try {
    const current = await getModelById(req.params.id);
    if (!current) {
      res.status(404).json({ ok: false, error: '模型不存在' });
      return;
    }

    const body = req.body || {};
    const nextAlias = normalizeAlias(body.alias ?? current.alias, current.alias);
    const next = {
      alias: nextAlias,
      name: String(body.name ?? current.name).trim(),
      enabled: body.enabled !== false,
      is_default: !!body.isDefault,
      updated_at: createIsoTimestamp(),
    };

    if (next.is_default) {
      await clearDefaultModels();
      const config = await loadGlobalConfig();
      await saveGlobalConfig({
        ...config,
        defaultModelAlias: nextAlias,
      });
    }

    const { error } = await supabaseAdmin
      .from('ai_models')
      .update(next)
      .eq('id', current.id);
    if (error) throw error;

    res.json({ ok: true, data: await getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '更新模型失败' });
  }
});

app.post('/api/admin/models/:id/test', async (req, res) => {
  try {
    const model = await getJoinedModel(await getModelById(req.params.id));
    if (!model) {
      res.status(404).json({ ok: false, error: '模型不存在' });
      return;
    }

    const client = createOpenAICompatibleClient(model.service);
    await client.chat.completions.create({
      model: model.name,
      temperature: 0,
      stream: false,
      messages: [
        {
          role: 'user',
          content: 'Reply with OK only.',
        },
      ],
      max_tokens: 8,
    });

    res.json({
      ok: true,
      message: '模型测试成功',
      model: {
        id: model.id,
        name: model.name,
        alias: model.alias,
      },
    });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '模型测试失败' });
  }
});

app.delete('/api/admin/models/:id', async (req, res) => {
  try {
    const current = await getModelById(req.params.id);
    if (!current) {
      res.status(404).json({ ok: false, error: '模型不存在' });
      return;
    }

    const { error } = await supabaseAdmin
      .from('ai_models')
      .delete()
      .eq('id', current.id);
    if (error) throw error;

    if (current.is_default) {
      await chooseFallbackDefaultModel(current.id);
    }

    res.json({ ok: true, data: await getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '删除模型失败' });
  }
});

app.get('/api/admin/users', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    res.json({
      ok: true,
      users: await getAdminUsers(search),
    });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '加载用户失败' });
  }
});

app.put('/api/admin/users/:id', async (req, res) => {
  try {
    const current = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();
    if (current.error) throw current.error;
    if (!current.data) {
      res.status(404).json({ ok: false, error: '用户不存在' });
      return;
    }

    const body = req.body || {};
    const updated = await updateAdminUser(String(req.params.id), {
      role: body.role === 'admin' ? 'admin' : 'user',
      is_invisible: !!body.isInvisible,
      display_name: String(body.displayName ?? current.data.display_name),
      is_banned: !!body.isBanned,
      banned_reason: String(body.bannedReason || ''),
      is_muted: !!body.isMuted,
      muted_reason: String(body.mutedReason || ''),
    }, current.data as Partial<ProfileRow>);

    if (String(current.data.display_name || '') !== String(updated.display_name || '')) {
      const { error: messageError } = await supabaseAdmin
        .from('messages')
        .update({
          sender_name: updated.display_name,
          sender_avatar: updated.avatar_url || '',
        })
        .eq('sender_user_id', updated.id)
        .eq('sender_type', 'user');
      if (messageError) throw messageError;
    }

    res.json({
      ok: true,
      user: {
        ...mapProfile(updated),
        createdAt: updated.created_at,
      },
    });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '更新用户失败' });
  }
});

app.get('/api/admin/messages', async (req, res) => {
  try {
    res.json({
      ok: true,
      messages: await getAdminMessages({
        search: String(req.query.search || '').trim(),
        scope: (['public', 'private', 'all'].includes(String(req.query.scope || 'all')) ? String(req.query.scope || 'all') : 'all') as 'public' | 'private' | 'all',
        senderType: (['user', 'ai', 'system', 'all'].includes(String(req.query.senderType || 'all')) ? String(req.query.senderType || 'all') : 'all') as 'user' | 'ai' | 'system' | 'all',
      }),
    });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '加载消息失败' });
  }
});

app.post('/api/admin/messages/bulk-delete', async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.map((id: unknown) => String(id || '').trim()).filter(Boolean)
      : [];
    if (ids.length === 0) {
      res.status(400).json({ ok: false, error: '请选择至少一条消息' });
      return;
    }

    const deleted = await bulkDeleteAdminMessages(ids);
    res.json({ ok: true, deleted });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '批量删除消息失败' });
  }
});

app.post('/api/admin/messages/clear-public', async (_req, res) => {
  try {
    const deleted = await clearPublicLobbyMessages();
    res.json({ ok: true, deleted });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '清空世界大厅消息失败' });
  }
});

app.put('/api/admin/messages/:id', async (req, res) => {
  try {
    const content = String(req.body?.content || '');
    if (!content.trim()) {
      res.status(400).json({ ok: false, error: '消息内容不能为空' });
      return;
    }

    const updated = await updateAdminMessage(String(req.params.id), content);
    res.json({ ok: true, message: mapMessage(updated) });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '更新消息失败' });
  }
});

app.delete('/api/admin/messages/:id', async (req, res) => {
  try {
    await deleteAdminMessage(String(req.params.id));
    res.json({ ok: true });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '删除消息失败' });
  }
});

app.get('/api/admin/conversations', async (req, res) => {
  try {
    res.json({
      ok: true,
      conversations: await getAdminConversationAudits({
        search: String(req.query.search || '').trim(),
        scope: (['public', 'private', 'all'].includes(String(req.query.scope || 'all')) ? String(req.query.scope || 'all') : 'all') as 'public' | 'private' | 'all',
      }),
    });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '加载会话审计失败' });
  }
});

app.get('/api/admin/conversations/:id/messages', async (req, res) => {
  try {
    const detail = await getAdminConversationAuditDetail(String(req.params.id || '').trim());
    if (!detail) {
      res.status(404).json({ ok: false, error: '会话不存在' });
      return;
    }
    res.json({ ok: true, ...detail });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '加载会话审计详情失败' });
  }
});

const httpServer = createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE,
  cors: {
    origin(origin, callback) {
      callback(null, isAllowedOrigin(origin));
    },
    methods: ['GET', 'POST'],
  },
});

function broadcastOnlineCount() {
  io.emit('online_count', getVisibleOnlineUsers().length);
}

function broadcastOnlineUsers() {
  io.emit('online_users', getVisibleOnlineUsers());
}

function getSocketIdsForUser(senderId: string) {
  return Array.from(onlineUsers.entries())
    .filter(([, user]) => user.senderId === senderId)
    .map(([socketId]) => socketId);
}

function emitToConversation(conversation: ConversationRow, event: string, payload: any) {
  if (conversation.scope === 'public') {
    io.emit(event, payload);
    return;
  }

  if (!conversation.owner_id) return;
  getSocketIdsForUser(conversation.owner_id).forEach((socketId) => {
    io.to(socketId).emit(event, payload);
  });
}

async function streamAiReply(options: {
  conversation: ConversationRow;
  cfg: GlobalConfig;
  targetModel: JoinedModel;
  aiMsgId: string;
  clientRequestId?: string;
  contextMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  replaceExisting?: boolean;
  existingMessage?: ReturnType<typeof mapMessage>;
  emitPlaceholder?: boolean;
}) {
  const {
    conversation,
    cfg,
    targetModel,
    aiMsgId,
    clientRequestId,
    contextMessages,
    replaceExisting = false,
    existingMessage,
    emitPlaceholder = true,
  } = options;

  if (!replaceExisting && emitPlaceholder) {
    emitToConversation(conversation, 'server_broadcast_message', {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      senderId: `ai:${targetModel.id}`,
      senderType: 'ai',
      senderName: '惊蛰 [AI]',
      senderAvatar: '',
      content: '',
      timestamp: Date.now(),
      isStreaming: true,
      clientRequestId,
    });
  } else {
    emitToConversation(conversation, 'ai_stream_chunk', {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      chunk: '',
      isFinal: false,
      replace: false,
    });
  }

  try {
    const client = createOpenAICompatibleClient(targetModel.service);
    const stream = await client.chat.completions.create({
      model: targetModel.name || 'gpt-4o-mini',
      temperature: cfg.temperature ?? 0.7,
      messages: contextMessages,
      stream: true,
    });

    let fullContent = '';
    let hasReplacedCurrentMessage = false;

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || '';
      if (!content) continue;

      fullContent += content;
      emitToConversation(conversation, 'ai_stream_chunk', {
        id: aiMsgId,
        conversationId: conversation.id,
        conversationScope: conversation.scope,
        chunk: filter.filter(content),
        isFinal: false,
        replace: replaceExisting && !hasReplacedCurrentMessage,
      });
      hasReplacedCurrentMessage = true;
    }

    const persistedMessage = {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      senderId: `ai:${targetModel.id}`,
      senderType: 'ai' as const,
      senderName: '惊蛰 [AI]',
      senderAvatar: '',
      content: filter.filter(fullContent),
      timestamp: existingMessage?.timestamp || Date.now(),
      isStreaming: false,
      attachment: undefined,
    };

    if (replaceExisting) {
      await overwriteMessage({
        id: persistedMessage.id,
        content: persistedMessage.content,
        senderName: persistedMessage.senderName,
        senderAvatar: persistedMessage.senderAvatar,
        timestamp: persistedMessage.timestamp,
        isStreaming: persistedMessage.isStreaming,
      });
    } else {
      await saveMessage(persistedMessage);
      await touchConversation(conversation.id);
    }

    emitToConversation(conversation, 'ai_stream_chunk', {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      chunk: '',
      isFinal: true,
      replace: replaceExisting && !hasReplacedCurrentMessage,
    });
  } catch (error: any) {
    console.error('AI Error:', error?.message || error);
    const errorContent = `\n[AI调用失败: ${error?.message || '未知错误'}]`;

    if (replaceExisting) {
      await overwriteMessage({
        id: aiMsgId,
        content: errorContent,
        senderName: '惊蛰 [AI]',
        senderAvatar: '',
        timestamp: existingMessage?.timestamp || Date.now(),
        isStreaming: false,
      });
    }

    emitToConversation(conversation, 'ai_stream_chunk', {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      chunk: errorContent,
      isFinal: true,
      replace: replaceExisting,
    });
  }
}

io.use(async (socket, next) => {
  try {
    const token =
      String((socket.handshake.auth as any)?.token || '').trim() ||
      String(socket.handshake.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      const authedSocket = socket as SocketWithAuth;
      authedSocket.data.guestIdentity = createGuestIdentity({
        guestId: String((socket.handshake.auth as any)?.guestId || ''),
        guestName: String((socket.handshake.auth as any)?.guestName || ''),
        guestAvatar: String((socket.handshake.auth as any)?.guestAvatar || ''),
      });
      next();
      return;
    }

    const auth = await authenticateAccessToken(token);
    if (!auth) {
      next(new Error('登录状态已失效'));
      return;
    }
    const accessError = getProfileAccessError(auth.profile, 'auth');
    if (accessError) {
      next(new Error(accessError));
      return;
    }

    const authedSocket = socket as SocketWithAuth;
    authedSocket.data.authUser = auth.user;
    authedSocket.data.authProfile = auth.profile;
    next();
  } catch (error) {
    next(new Error('鉴权失败'));
  }
});

io.on('connection', (socket) => {
  const authedSocket = socket as SocketWithAuth;
  const authUser = authedSocket.data.authUser;
  const profile = authedSocket.data.authProfile;
  const guestIdentity = authedSocket.data.guestIdentity;
  const senderIp = getSocketIp(socket);
  const senderState = authUser && profile
    ? {
        senderId: authUser.id,
        senderName: profile.display_name,
        senderAvatar: profile.avatar_url,
        isInvisible: profile.is_invisible,
      }
    : guestIdentity!;

  onlineUsers.set(socket.id, senderState);

  socket.emit('online_users', getVisibleOnlineUsers());
  broadcastOnlineUsers();
  broadcastOnlineCount();

  socket.on('disconnect', () => {
    onlineUsers.delete(socket.id);
    broadcastOnlineUsers();
    broadcastOnlineCount();
  });

  socket.on('client_send_message', async (data) => {
    try {
      const clientRequestId = String(data?.clientRequestId || '').trim() || undefined;
      const latestProfile = authUser ? await getProfileById(authUser.id) : profile;
      const messageAccessError = getProfileAccessError(latestProfile, 'message');
      if (messageAccessError) {
        socket.emit('send_blocked', {
          word: '',
          reason: messageAccessError,
          clientRequestId,
        });
        return;
      }

      const rawContent = String(data?.content || '');
      const conversationId = String(data?.conversationId || '').trim() || 'public-lobby';
      const conversation = await getConversationById(conversationId);
      if (!conversation) return;
      if (conversation.scope === 'private' && (!authUser || conversation.owner_id !== authUser.id)) return;

      const blockedWord = checkSensitiveWords(rawContent);
      if (blockedWord) {
        socket.emit('send_blocked', {
          word: blockedWord,
          reason: `内容包含违禁词“${blockedWord}”`,
          clientRequestId,
        });
        return;
      }

      const cleanContent = filter.filter(rawContent);
      const activeSenderName = authUser && latestProfile ? latestProfile.display_name : senderState.senderName;
      const activeSenderAvatar = authUser && latestProfile ? latestProfile.avatar_url : (senderState.senderAvatar || '');
      const newMessage = {
        id: uuidv4(),
        conversationId: conversation.id,
        conversationScope: conversation.scope,
        senderId: senderState.senderId,
        senderType: 'user' as const,
        senderName: activeSenderName,
        senderAvatar: activeSenderAvatar,
        content: cleanContent,
        timestamp: Date.now(),
        isStreaming: false,
        clientRequestId,
        attachment: data?.attachment || undefined,
      };

      await saveMessage(newMessage);
      await touchConversation(conversation.id);
      emitToConversation(conversation, 'server_broadcast_message', newMessage);

      const cfg = await loadGlobalConfig();
      const targetModel = conversation.scope === 'private'
        ? await getDefaultModel()
        : (cfg.enabled ? await resolveMentionedModel(rawContent) : null);

      if (conversation.scope === 'private' && !targetModel) {
        socket.emit('send_blocked', {
          word: '',
          reason: '当前没有可用的默认模型，请先到后台启用并设置默认模型。',
          clientRequestId,
        });
        return;
      }

      if (targetModel) {
        const isGuest = !authUser;
        const senderQuotaKey = isGuest ? `guest:${senderState.senderId}` : `user:${authUser.id}`;
        const quota = getAiQuotaDecision({
          isGuest,
          senderKey: senderQuotaKey,
          ip: senderIp,
        });
        if (!quota.allowed) {
          socket.emit('send_blocked', {
            word: '',
            reason: quota.reason,
            clientRequestId,
          });
          return;
        }

        if (!tryAcquireActiveGenerationSlot(senderQuotaKey)) {
          socket.emit('send_blocked', {
            word: '',
            reason: '你还有一个 AI 回复正在生成，请稍等当前回复完成后再试。',
            clientRequestId,
          });
          return;
        }

        try {
          const aiMsgId = uuidv4();
          emitToConversation(conversation, 'server_broadcast_message', {
            id: aiMsgId,
            clientRequestId,
            conversationId: conversation.id,
            conversationScope: conversation.scope,
            senderId: `ai:${targetModel.id}`,
            senderType: 'ai',
            senderName: '惊蛰 [AI]',
            senderAvatar: '',
            content: '',
            timestamp: Date.now(),
            isStreaming: true,
          });

          await streamAiReply({
            conversation,
            cfg,
            targetModel,
            aiMsgId,
            clientRequestId,
            contextMessages: [
              { role: 'system', content: cfg.systemPrompt || DEFAULT_GLOBAL_CONFIG.systemPrompt },
              ...(conversation.scope === 'public'
                ? await buildPublicAiMessages(conversation.id)
                : await buildPrivateAiMessages(conversation.id)),
            ],
            emitPlaceholder: false,
          });
        } finally {
          releaseActiveGenerationSlot(senderQuotaKey);
        }
      }
    } catch (error) {
      console.error('send message error:', error);
    }
  });

  socket.on('client_regenerate_ai_message', async (data) => {
    try {
      const latestProfile = authUser ? await getProfileById(authUser.id) : profile;
      const messageAccessError = getProfileAccessError(latestProfile, 'message');
      if (messageAccessError) {
        socket.emit('send_blocked', {
          word: '',
          reason: messageAccessError,
        });
        return;
      }

      const conversationId = String(data?.conversationId || '').trim();
      const targetMessageId = String(data?.messageId || '').trim();
      if (!conversationId || !targetMessageId) return;

      const conversation = await getConversationById(conversationId);
      if (!authUser || !conversation || conversation.scope !== 'private' || conversation.owner_id !== authUser.id) return;

      const messages = (await getConversationMessages(conversation.id)).map(mapMessage);
      const targetIndex = messages.findIndex((message) => message.id === targetMessageId);
      if (targetIndex <= 0) return;

      const targetMessage = messages[targetIndex];
      if (!targetMessage || targetMessage.senderType !== 'ai') return;

      const sourceMessageExists = [...messages.slice(0, targetIndex)].some((message) => message.senderType === 'user');
      if (!sourceMessageExists) return;

      const cfg = await loadGlobalConfig();
      const targetModel = await getDefaultModel();
      if (!targetModel) return;

      const senderQuotaKey = `user:${authUser.id}`;
      const quota = getAiQuotaDecision({
        isGuest: false,
        senderKey: senderQuotaKey,
        ip: senderIp,
      });
      if (!quota.allowed) {
        socket.emit('send_blocked', {
          word: '',
          reason: quota.reason,
        });
        return;
      }

      if (!tryAcquireActiveGenerationSlot(senderQuotaKey)) {
        socket.emit('send_blocked', {
          word: '',
          reason: '你还有一个 AI 回复正在生成，请稍等当前回复完成后再试。',
        });
        return;
      }

      try {
        await streamAiReply({
          conversation,
          cfg,
          targetModel,
          aiMsgId: targetMessage.id,
          replaceExisting: true,
          existingMessage: targetMessage,
          contextMessages: [
            { role: 'system', content: cfg.systemPrompt || DEFAULT_GLOBAL_CONFIG.systemPrompt },
            ...await buildPrivateAiMessages(conversation.id, targetMessage.id),
          ],
        });
      } finally {
        releaseActiveGenerationSlot(senderQuotaKey);
      }
    } catch (error) {
      console.error('regenerate ai message error:', error);
    }
  });

  socket.on('client_update_profile', async (data) => {
    try {
      if (!authUser || !profile) return;
      const latestProfile = await getProfileById(authUser.id);
      if (!latestProfile) return;
      const accessError = getProfileAccessError(latestProfile, 'auth');
      if (accessError) return;

      const nextName = normalizeSenderName(String(data?.senderName || '').trim()) || latestProfile.display_name;
      const nextAvatar = String(data?.senderAvatar || '').trim();
      const nextInvisible = !!data?.isInvisible;

      const { data: updatedProfile, error: profileError } = await supabaseAdmin
        .from('profiles')
        .update({
          display_name: nextName,
          avatar_url: nextAvatar,
          is_invisible: nextInvisible,
          updated_at: createIsoTimestamp(),
        })
        .eq('id', authUser.id)
        .select('*')
        .single();
      if (profileError || !updatedProfile) throw profileError || new Error('更新个人资料失败');

      const { error: messageError } = await supabaseAdmin
        .from('messages')
        .update({
          sender_name: nextName,
          sender_avatar: nextAvatar,
        })
        .eq('sender_user_id', authUser.id)
        .eq('sender_type', 'user');
      if (messageError) throw messageError;

      authedSocket.data.authProfile = updatedProfile as ProfileRow;
      onlineUsers.set(socket.id, {
        senderId: authUser.id,
        senderName: nextName,
        senderAvatar: nextAvatar,
        isInvisible: nextInvisible,
      });

      io.emit('profile_updated', {
        senderId: authUser.id,
        senderName: nextName,
        senderAvatar: nextAvatar,
        isInvisible: nextInvisible,
      });
      broadcastOnlineUsers();
      broadcastOnlineCount();
    } catch (error) {
      console.error('profile update error:', error);
    }
  });
});

const PORT = process.env.PORT || 3001;

async function start() {
  validateSecurityConfig();
  await ensureBaseData();
  httpServer.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
  });
}

start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});

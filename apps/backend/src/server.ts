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

const DEFAULT_GLOBAL_CONFIG: GlobalConfig = {
  enabled: true,
  systemPrompt: '你是一个专业的AI助手。请注意：你的回复中如果包含敏感词汇也会被自动过滤。',
  temperature: 0.7,
  triggerPrefix: '@AI',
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

function extractAdminToken(req: Request) {
  const headerToken = String(req.header('x-admin-token') || '').trim();
  if (headerToken) return headerToken;

  const authHeader = String(req.header('authorization') || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  return '';
}

function extractBearerToken(req: Request) {
  const authHeader = String(req.header('authorization') || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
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

function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const configuredToken = String(process.env.ADMIN_TOKEN || '').trim();
  if (!configuredToken) {
    next();
    return;
  }

  const providedToken = extractAdminToken(req);
  if (!providedToken || !secureTokenEqual(providedToken, configuredToken)) {
    res.status(401).json({ ok: false, error: '未授权的管理请求' });
    return;
  }

  next();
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

  const { count, error: countError } = await supabaseAdmin
    .from('ai_services')
    .select('*', { head: true, count: 'exact' });
  if (countError) throw countError;

  if ((count || 0) > 0) return;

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
    name: PROVIDER_DEFAULTS.openai.model,
    enabled: true,
    is_default: true,
    created_at: now,
    updated_at: now,
  });
  if (modelError) throw modelError;
}

async function loadGlobalConfig(): Promise<GlobalConfig> {
  const { data, error } = await supabaseAdmin
    .from('app_settings')
    .select('value')
    .eq('key', 'global_ai')
    .maybeSingle();

  if (error) throw error;
  if (!data?.value) return DEFAULT_GLOBAL_CONFIG;

  return {
    ...DEFAULT_GLOBAL_CONFIG,
    ...(data.value as Partial<GlobalConfig>),
  };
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
  return new OpenAI({
    apiKey: service.api_key || 'sk-fake',
    baseURL: service.base_url || 'https://api.openai.com/v1',
  });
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

async function getDefaultModel() {
  const { data, error } = await supabaseAdmin
    .from('ai_models')
    .select('*')
    .eq('is_default', true)
    .maybeSingle();
  if (error) throw error;
  return getJoinedModel((data as ModelRow | null) || null);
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
    .neq('id', '');
  if (error) throw error;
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

async function getConversationById(conversationId: string) {
  const { data, error } = await supabaseAdmin
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (error) throw error;
  return (data as ConversationRow | null) || null;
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

    for (const conversation of (privateRows || []) as ConversationRow[]) {
      const messages = await getConversationMessages(conversation.id);
      privateConversations.push(buildConversationRecord(conversation, messages));
    }
  }

  return {
    publicConversation: buildConversationRecord(publicConversation, publicMessages),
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
  const token = String(mention[1] || '').trim().toLowerCase();
  const alias = normalizeAlias(mention[1], '');
  const defaultTokens = new Set([
    normalizeAlias(config.triggerPrefix || 'ai', 'ai'),
    String(config.triggerPrefix || '@AI').trim().replace(/^@+/, '').toLowerCase(),
    'ai',
    'ai助手',
    '星灵',
    '惊蛰',
  ]);

  if (defaultTokens.has(token) || (alias && defaultTokens.has(alias))) {
    return getDefaultModel();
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
      api_key: body.apiKey && !String(body.apiKey).startsWith('***') ? String(body.apiKey) : current.api_key,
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

    const client = createOpenAICompatibleClient(service);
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

    const client = createOpenAICompatibleClient(service);
    const models = await client.models.list();
    const items = Array.isArray(models.data) ? models.data : [];
    const { data: existingRows, error: existingError } = await supabaseAdmin
      .from('ai_models')
      .select('*')
      .eq('service_id', service.id);
    if (existingError) throw existingError;

    const existingByName = new Set(
      ((existingRows || []) as ModelRow[]).map((model) => String(model.name || '').toLowerCase()),
    );

    const now = createIsoTimestamp();
    const inserts = items
      .map((item: any) => String(item.id || '').trim())
      .filter(Boolean)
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

    res.json({ ok: true, data: await getAdminPayload(), loaded: inserts.length });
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
  contextMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  replaceExisting?: boolean;
  existingMessage?: ReturnType<typeof mapMessage>;
}) {
  const {
    conversation,
    cfg,
    targetModel,
    aiMsgId,
    contextMessages,
    replaceExisting = false,
    existingMessage,
  } = options;

  if (!replaceExisting) {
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
        });
        return;
      }

      const cleanContent = filter.filter(rawContent);
      const newMessage = {
        id: uuidv4(),
        conversationId: conversation.id,
        conversationScope: conversation.scope,
        senderId: senderState.senderId,
        senderType: 'user' as const,
        senderName: senderState.senderName,
        senderAvatar: senderState.senderAvatar || '',
        content: cleanContent,
        timestamp: Date.now(),
        isStreaming: false,
        attachment: data?.attachment || undefined,
      };

      await saveMessage(newMessage);
      await touchConversation(conversation.id);
      emitToConversation(conversation, 'server_broadcast_message', newMessage);

      const cfg = await loadGlobalConfig();
      const targetModel = conversation.scope === 'private'
        ? await getDefaultModel()
        : (cfg.enabled ? await resolveMentionedModel(rawContent) : null);

      if (targetModel) {
        await streamAiReply({
          conversation,
          cfg,
          targetModel,
          aiMsgId: uuidv4(),
          contextMessages: [
            { role: 'system', content: cfg.systemPrompt || DEFAULT_GLOBAL_CONFIG.systemPrompt },
            ...(conversation.scope === 'public'
              ? await buildPublicAiMessages(conversation.id)
              : await buildPrivateAiMessages(conversation.id)),
          ],
        });
      }
    } catch (error) {
      console.error('send message error:', error);
    }
  });

  socket.on('client_regenerate_ai_message', async (data) => {
    try {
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
    } catch (error) {
      console.error('regenerate ai message error:', error);
    }
  });

  socket.on('client_update_profile', async (data) => {
    try {
      if (!authUser || !profile) return;

      const nextName = normalizeSenderName(String(data?.senderName || '').trim()) || profile.display_name;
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
  await ensureBaseData();
  httpServer.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
  });
}

start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});

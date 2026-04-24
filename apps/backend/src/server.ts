import express, { NextFunction, Request, Response } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';
import OpenAI from 'openai';
import Database from 'better-sqlite3';
import path from 'path';
import { randomUUID, timingSafeEqual } from 'crypto';
import { checkSensitiveWords } from './utils/sensitiveWords';

dotenv.config();

// --- 1. 数据库初始化 ---
const dbPath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, '../chat.db');
const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversationId TEXT,
    conversationScope TEXT,
    senderId TEXT,
    senderType TEXT,
    senderName TEXT,
    senderAvatar TEXT,
    content TEXT,
    timestamp INTEGER,
    isStreaming INTEGER
  )
`);

const messageColumns = db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
if (!messageColumns.some((column) => column.name === 'conversationId')) {
  db.exec("ALTER TABLE messages ADD COLUMN conversationId TEXT DEFAULT 'public-lobby'");
}
if (!messageColumns.some((column) => column.name === 'conversationScope')) {
  db.exec("ALTER TABLE messages ADD COLUMN conversationScope TEXT DEFAULT 'public'");
}
if (!messageColumns.some((column) => column.name === 'senderId')) {
  db.exec('ALTER TABLE messages ADD COLUMN senderId TEXT');
}
if (!messageColumns.some((column) => column.name === 'attachment')) {
  db.exec('ALTER TABLE messages ADD COLUMN attachment TEXT');
}
if (!messageColumns.some((column) => column.name === 'senderAvatar')) {
  db.exec('ALTER TABLE messages ADD COLUMN senderAvatar TEXT');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    ownerId TEXT,
    title TEXT,
    scope TEXT,
    description TEXT,
    isDefault INTEGER DEFAULT 0,
    createdAt INTEGER,
    updatedAt INTEGER
  )
`);

const conversationColumns = db.prepare("PRAGMA table_info(conversations)").all() as Array<{ name: string }>;
if (!conversationColumns.some((column) => column.name === 'ownerId')) {
  db.exec('ALTER TABLE conversations ADD COLUMN ownerId TEXT');
}
if (!conversationColumns.some((column) => column.name === 'description')) {
  db.exec('ALTER TABLE conversations ADD COLUMN description TEXT');
}
if (!conversationColumns.some((column) => column.name === 'isDefault')) {
  db.exec('ALTER TABLE conversations ADD COLUMN isDefault INTEGER DEFAULT 0');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS ai_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    provider TEXT,
    apiKey TEXT,
    baseURL TEXT,
    model TEXT,
    systemPrompt TEXT,
    temperature REAL,
    triggerPrefix TEXT,
    enabled INTEGER
  )
`);

const aiConfigColumns = db.prepare("PRAGMA table_info(ai_config)").all() as Array<{ name: string }>;
if (!aiConfigColumns.some((column) => column.name === 'defaultModelAlias')) {
  db.exec("ALTER TABLE ai_config ADD COLUMN defaultModelAlias TEXT");
}

db.exec(`
  CREATE TABLE IF NOT EXISTS ai_services (
    id TEXT PRIMARY KEY,
    alias TEXT UNIQUE,
    name TEXT,
    provider TEXT,
    apiKey TEXT,
    baseURL TEXT,
    enabled INTEGER DEFAULT 1,
    createdAt INTEGER,
    updatedAt INTEGER
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS ai_models (
    id TEXT PRIMARY KEY,
    serviceId TEXT,
    alias TEXT UNIQUE,
    name TEXT,
    enabled INTEGER DEFAULT 1,
    isDefault INTEGER DEFAULT 0,
    createdAt INTEGER,
    updatedAt INTEGER
  )
`);

const insertMsg = db.prepare(`
  INSERT INTO messages (id, conversationId, conversationScope, senderId, senderType, senderName, senderAvatar, content, timestamp, isStreaming, attachment)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateMessageStmt = db.prepare(`
  UPDATE messages
  SET content = ?, isStreaming = ?, timestamp = ?, senderName = ?, senderAvatar = ?, attachment = ?
  WHERE id = ?
`);
const updateSenderProfileById = db.prepare(`
  UPDATE messages
  SET senderName = ?, senderAvatar = ?
  WHERE senderId = ? AND senderType = 'user'
`);
const getAllMsgsAsc = db.prepare('SELECT * FROM messages ORDER BY timestamp ASC');
const getMessagesByConversationStmt = db.prepare('SELECT * FROM messages WHERE conversationId = ? ORDER BY timestamp ASC');
const insertConversationStmt = db.prepare(`
  INSERT INTO conversations (id, ownerId, title, scope, description, isDefault, createdAt, updatedAt)
  VALUES (@id, @ownerId, @title, @scope, @description, @isDefault, @createdAt, @updatedAt)
`);
const updateConversationStmt = db.prepare(`
  UPDATE conversations
  SET title = @title, description = @description, updatedAt = @updatedAt
  WHERE id = @id
`);
const getConversationByIdStmt = db.prepare('SELECT * FROM conversations WHERE id = ?');
const getPublicConversationStmt = db.prepare("SELECT * FROM conversations WHERE id = 'public-lobby' LIMIT 1");
const getPrivateConversationsByOwnerStmt = db.prepare(`
  SELECT * FROM conversations
  WHERE scope = 'private' AND ownerId = ?
  ORDER BY updatedAt DESC
`);
const deleteMessagesByOwnerPrivateStmt = db.prepare(`
  DELETE FROM messages
  WHERE conversationId IN (
    SELECT id FROM conversations WHERE scope = 'private' AND ownerId = ?
  )
`);
const deleteMessagesByConversationStmt = db.prepare('DELETE FROM messages WHERE conversationId = ?');
const deletePrivateConversationsByOwnerStmt = db.prepare(`
  DELETE FROM conversations
  WHERE scope = 'private' AND ownerId = ?
`);
const deleteConversationByIdStmt = db.prepare(`
  DELETE FROM conversations
  WHERE id = ? AND scope = 'private' AND ownerId = ?
`);
const getConfig = db.prepare('SELECT * FROM ai_config WHERE id = 1');
const getServiceCount = db.prepare('SELECT COUNT(*) as count FROM ai_services');
const getServicesStmt = db.prepare('SELECT * FROM ai_services ORDER BY createdAt ASC');
const getModelsStmt = db.prepare('SELECT * FROM ai_models ORDER BY createdAt ASC');
const getEnabledModelsStmt = db.prepare(`
  SELECT m.*, s.provider, s.apiKey, s.baseURL, s.enabled as serviceEnabled, s.name as serviceName, s.alias as serviceAlias
  FROM ai_models m
  JOIN ai_services s ON s.id = m.serviceId
  WHERE m.enabled = 1 AND s.enabled = 1
`);
const getDefaultModelStmt = db.prepare(`
  SELECT m.*, s.provider, s.apiKey, s.baseURL, s.enabled as serviceEnabled, s.name as serviceName, s.alias as serviceAlias
  FROM ai_models m
  JOIN ai_services s ON s.id = m.serviceId
  WHERE m.isDefault = 1 AND m.enabled = 1 AND s.enabled = 1
  LIMIT 1
`);
const getModelByAliasStmt = db.prepare(`
  SELECT m.*, s.provider, s.apiKey, s.baseURL, s.enabled as serviceEnabled, s.name as serviceName, s.alias as serviceAlias
  FROM ai_models m
  JOIN ai_services s ON s.id = m.serviceId
  WHERE lower(m.alias) = lower(?) AND m.enabled = 1 AND s.enabled = 1
  LIMIT 1
`);
const upsertConfig = db.prepare(`
  INSERT INTO ai_config (id, provider, apiKey, baseURL, model, systemPrompt, temperature, triggerPrefix, enabled, defaultModelAlias)
  VALUES (1, @provider, @apiKey, @baseURL, @model, @systemPrompt, @temperature, @triggerPrefix, @enabled, @defaultModelAlias)
  ON CONFLICT(id) DO UPDATE SET
    provider=@provider, apiKey=@apiKey, baseURL=@baseURL, model=@model,
    systemPrompt=@systemPrompt, temperature=@temperature, triggerPrefix=@triggerPrefix, enabled=@enabled,
    defaultModelAlias=@defaultModelAlias
`);
const insertServiceStmt = db.prepare(`
  INSERT INTO ai_services (id, alias, name, provider, apiKey, baseURL, enabled, createdAt, updatedAt)
  VALUES (@id, @alias, @name, @provider, @apiKey, @baseURL, @enabled, @createdAt, @updatedAt)
`);
const updateServiceStmt = db.prepare(`
  UPDATE ai_services
  SET alias=@alias, name=@name, provider=@provider, apiKey=@apiKey, baseURL=@baseURL, enabled=@enabled, updatedAt=@updatedAt
  WHERE id=@id
`);
const getServiceByIdStmt = db.prepare('SELECT * FROM ai_services WHERE id = ?');
const getModelsByServiceIdStmt = db.prepare('SELECT * FROM ai_models WHERE serviceId = ? ORDER BY createdAt ASC');
const getModelByIdStmt = db.prepare('SELECT * FROM ai_models WHERE id = ?');
const deleteModelStmt = db.prepare('DELETE FROM ai_models WHERE id = ?');
const insertModelStmt = db.prepare(`
  INSERT INTO ai_models (id, serviceId, alias, name, enabled, isDefault, createdAt, updatedAt)
  VALUES (@id, @serviceId, @alias, @name, @enabled, @isDefault, @createdAt, @updatedAt)
`);
const updateModelStmt = db.prepare(`
  UPDATE ai_models
  SET alias=@alias, name=@name, enabled=@enabled, isDefault=@isDefault, updatedAt=@updatedAt
  WHERE id=@id
`);
const clearDefaultModelsStmt = db.prepare('UPDATE ai_models SET isDefault = 0');

// 供应商默认 baseURL
const PROVIDER_DEFAULTS: Record<string, { baseURL: string; model: string }> = {
  'openai': { baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  'openai-response': { baseURL: 'https://api.openai.com/v1', model: 'gpt-4o' },
  'gemini': { baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-1.5-flash' },
  'anthropic': { baseURL: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-6' },
  'azure-openai': { baseURL: '', model: 'gpt-4o' },
  'new-api': { baseURL: '', model: '' },
  'cherryin': { baseURL: '', model: '' },
  'ollama': { baseURL: 'http://localhost:11434/v1', model: 'llama3' },
  'deepseek': { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
};

const DEFAULT_CORS_ORIGINS = ['http://localhost:3000'];
const ALLOWED_ORIGINS = String(process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const MAX_HTTP_BUFFER_SIZE = Number(process.env.SOCKET_MAX_HTTP_BUFFER_SIZE || 2 * 1024 * 1024);
const JSON_LIMIT = process.env.JSON_LIMIT || '1mb';

function loadConfig() {
  const row = getConfig.get() as any;
  if (row) return row;
  const defaults = {
    provider: 'openai',
    apiKey: process.env.OPENAI_API_KEY || '',
    baseURL: process.env.OPENAI_BASE_URL || PROVIDER_DEFAULTS.openai.baseURL,
    model: 'gpt-4o-mini',
    systemPrompt: '你是一个专业的AI助手。请注意：你的回复中如果包含敏感词汇也会被自动过滤。',
    temperature: 0.7,
    triggerPrefix: '@AI',
    enabled: 1,
    defaultModelAlias: 'ai',
  };
  upsertConfig.run(defaults);
  return defaults;
}

function normalizeSenderName(name: string) {
  return String(name || '').trim().slice(0, 20);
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

function maskApiKey(apiKey: string) {
  return apiKey ? `***${String(apiKey).slice(-4)}` : '';
}

function hydrateService(service: any, models: any[]) {
  return {
    ...service,
    enabled: !!service.enabled,
    apiKey: maskApiKey(service.apiKey || ''),
    models: models.map((model) => ({
      ...model,
      enabled: !!model.enabled,
      isDefault: !!model.isDefault,
    })),
  };
}

function listServicesWithModels(maskSecrets = true) {
  const services = (getServicesStmt.all() as any[]).map((service) => ({
    ...service,
    enabled: !!service.enabled,
    apiKey: maskSecrets ? maskApiKey(service.apiKey || '') : service.apiKey,
  }));
  const models = getModelsStmt.all() as any[];

  return services.map((service) => ({
    ...service,
    models: models
      .filter((model) => model.serviceId === service.id)
      .map((model) => ({
        ...model,
        enabled: !!model.enabled,
        isDefault: !!model.isDefault,
      })),
  }));
}

function ensureLegacyDefaultService() {
  const count = (getServiceCount.get() as { count: number }).count;
  if (count > 0) return;

  const cfg = loadConfig();
  const now = Date.now();
  const serviceId = randomUUID();
  const modelId = randomUUID();
  const serviceAlias = normalizeAlias(cfg.provider || 'openai', 'openai');
  const modelAlias = normalizeAlias(cfg.defaultModelAlias || cfg.triggerPrefix || 'ai', 'ai');

  insertServiceStmt.run({
    id: serviceId,
    alias: serviceAlias,
    name: cfg.provider || 'OpenAI',
    provider: cfg.provider || 'openai',
    apiKey: cfg.apiKey || '',
    baseURL: cfg.baseURL || PROVIDER_DEFAULTS.openai.baseURL,
    enabled: cfg.enabled ? 1 : 0,
    createdAt: now,
    updatedAt: now,
  });

  insertModelStmt.run({
    id: modelId,
    serviceId,
    alias: modelAlias,
    name: cfg.model || PROVIDER_DEFAULTS.openai.model,
    enabled: 1,
    isDefault: 1,
    createdAt: now,
    updatedAt: now,
  });

  upsertConfig.run({
    ...cfg,
    defaultModelAlias: modelAlias,
  });
}

ensureLegacyDefaultService();

function ensureBaseConversations() {
  const publicLobby = getPublicConversationStmt.get() as any;
  const lobbyDescription = '全站用户的公共交流空间';
  if (!publicLobby) {
    const now = Date.now();
    insertConversationStmt.run({
      id: 'public-lobby',
      ownerId: null,
      title: '世界大厅',
      scope: 'public',
      description: lobbyDescription,
      isDefault: 1,
      createdAt: now,
      updatedAt: now,
    });
  } else if (publicLobby.description !== lobbyDescription) {
    db.prepare(`
      UPDATE conversations
      SET description = ?, updatedAt = ?
      WHERE id = 'public-lobby'
    `).run(lobbyDescription, Date.now());
  }

  db.exec(`
    UPDATE messages
    SET conversationId = COALESCE(NULLIF(conversationId, ''), 'public-lobby'),
        conversationScope = COALESCE(NULLIF(conversationScope, ''), 'public')
    WHERE conversationId IS NULL OR conversationId = '' OR conversationScope IS NULL OR conversationScope = ''
  `);
}

ensureBaseConversations();

function getAdminPayload() {
  const cfg = loadConfig();
  return {
    global: {
      enabled: !!cfg.enabled,
      systemPrompt: cfg.systemPrompt || '',
      temperature: cfg.temperature ?? 0.7,
      triggerPrefix: cfg.triggerPrefix || '@AI',
      defaultModelAlias: cfg.defaultModelAlias || 'ai',
    },
    services: listServicesWithModels(true),
  };
}

function chooseFallbackDefaultModel(excludedModelId?: string) {
  const models = getModelsStmt.all() as any[];
  const candidates = models.filter((model) => model.id !== excludedModelId);
  if (candidates.length === 0) {
    clearDefaultModelsStmt.run();
    const cfg = loadConfig();
    upsertConfig.run({
      ...cfg,
      defaultModelAlias: 'ai',
    });
    return null;
  }

  const nextDefault =
    candidates.find((model) => !!model.enabled) ||
    candidates[0];

  clearDefaultModelsStmt.run();
  updateModelStmt.run({
    id: nextDefault.id,
    alias: nextDefault.alias,
    name: nextDefault.name,
    enabled: nextDefault.enabled ? 1 : 0,
    isDefault: 1,
    updatedAt: Date.now(),
  });

  const cfg = loadConfig();
  upsertConfig.run({
    ...cfg,
    defaultModelAlias: nextDefault.alias,
  });

  return nextDefault;
}

async function createOpenAICompatibleClient(service: any) {
  return new OpenAI({
    apiKey: service.apiKey || 'sk-fake',
    baseURL: service.baseURL || 'https://api.openai.com/v1',
  });
}

function getAllowedOrigins() {
  return ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS : DEFAULT_CORS_ORIGINS;
}

function isAllowedOrigin(origin?: string) {
  if (!origin) return true;
  const allowedOrigins = getAllowedOrigins();
  return allowedOrigins.includes('*') || allowedOrigins.includes(origin);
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

function secureTokenEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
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

// --- 2. 敏感词 ---
class WordFilter {
  private sensitiveWords = ['暴力', '色情', '广告', '诈骗', '黑客'];
  filter(text: string): string {
    let r = text;
    this.sensitiveWords.forEach(w => { r = r.replace(new RegExp(w, 'gi'), '***'); });
    return r;
  }
}
const filter = new WordFilter();

// --- 3. 服务器 ---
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

app.get('/api/conversations', (req, res) => {
  const ownerId = String(req.query.ownerId || '').trim();
  res.json(getConversationOverview(ownerId));
});

app.get('/api/conversations/:id', (req, res) => {
  const ownerId = String(req.query.ownerId || '').trim();
  const conversationId = String(req.params.id || '').trim();
  const detail = getConversationDetail(conversationId, ownerId);

  if (!detail) {
    res.status(404).json({ ok: false, error: '会话不存在' });
    return;
  }

  res.json(detail);
});

app.post('/api/conversations', (req, res) => {
  const ownerId = String(req.body?.ownerId || '').trim();
  const title = String(req.body?.title || '').trim();

  if (!ownerId) {
    res.status(400).json({ ok: false, error: '缺少 ownerId' });
    return;
  }

  const conversation = createPrivateConversation(ownerId, title);
  res.json({
    ok: true,
    conversation,
    messages: [],
  });
});

app.delete('/api/conversations/private', (req, res) => {
  const ownerId = String(req.query.ownerId || '').trim();
  if (!ownerId) {
    res.status(400).json({ ok: false, error: '缺少 ownerId' });
    return;
  }

  clearPrivateConversations(ownerId);
  res.json({ ok: true });
});

app.delete('/api/conversations/:id', (req, res) => {
  const ownerId = String(req.query.ownerId || '').trim();
  const conversationId = String(req.params.id || '').trim();
  if (!ownerId || !conversationId) {
    res.status(400).json({ ok: false, error: '缺少必要参数' });
    return;
  }

  const conversation = getConversationByIdStmt.get(conversationId) as any;
  if (!conversation || conversation.scope !== 'private' || conversation.ownerId !== ownerId) {
    res.status(404).json({ ok: false, error: '私聊会话不存在' });
    return;
  }

  deleteMessagesByConversationStmt.run(conversationId);
  deleteConversationByIdStmt.run(conversationId, ownerId);

  for (const key of Array.from(userAiContexts.keys())) {
    if (key.startsWith(`${conversationId}::`)) {
      userAiContexts.delete(key);
    }
  }

  res.json({ ok: true });
});

app.use('/api/admin', requireAdminAuth);

// 配置 API
app.get('/api/admin/config', (_req, res) => {
  res.json(getAdminPayload());
});

app.get('/api/admin/providers', (_req, res) => {
  res.json(PROVIDER_DEFAULTS);
});

app.put('/api/admin/config', (req, res) => {
  const current = loadConfig();
  const body = req.body || {};
  const next = {
    provider: current.provider,
    apiKey: current.apiKey,
    baseURL: current.baseURL,
    model: current.model,
    systemPrompt: body.systemPrompt ?? current.systemPrompt,
    temperature: body.temperature ?? current.temperature,
    triggerPrefix: body.triggerPrefix ?? current.triggerPrefix,
    enabled: body.enabled ? 1 : 0,
    defaultModelAlias: body.defaultModelAlias ?? current.defaultModelAlias ?? 'ai',
  };
  upsertConfig.run(next);
  res.json({ ok: true, data: getAdminPayload() });
});

app.post('/api/admin/services', (req, res) => {
  const body = req.body || {};
  const now = Date.now();
  const service = {
    id: randomUUID(),
    alias: normalizeAlias(body.alias || body.name || body.provider || 'service', 'service'),
    name: String(body.name || body.provider || '新服务').trim(),
    provider: String(body.provider || 'openai').trim(),
    apiKey: String(body.apiKey || '').trim(),
    baseURL: String(body.baseURL || '').trim(),
    enabled: body.enabled === false ? 0 : 1,
    createdAt: now,
    updatedAt: now,
  };

  try {
    insertServiceStmt.run(service);
    res.json({ ok: true, serviceId: service.id, data: getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '创建服务失败' });
  }
});

app.put('/api/admin/services/:id', (req, res) => {
  const current = getServiceByIdStmt.get(req.params.id) as any;
  if (!current) {
    res.status(404).json({ ok: false, error: '服务不存在' });
    return;
  }

  const body = req.body || {};
  const next = {
    id: current.id,
    alias: normalizeAlias(body.alias ?? current.alias, current.alias),
    name: String(body.name ?? current.name).trim(),
    provider: String(body.provider ?? current.provider).trim(),
    apiKey: body.apiKey && !String(body.apiKey).startsWith('***') ? String(body.apiKey) : current.apiKey,
    baseURL: String(body.baseURL ?? current.baseURL).trim(),
    enabled: body.enabled === false ? 0 : 1,
    updatedAt: Date.now(),
  };

  try {
    updateServiceStmt.run(next);
    res.json({ ok: true, data: getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '更新服务失败' });
  }
});

app.post('/api/admin/services/:id/check', async (req, res) => {
  const service = getServiceByIdStmt.get(req.params.id) as any;
  if (!service) {
    res.status(404).json({ ok: false, error: '服务不存在' });
    return;
  }

  try {
    const client = await createOpenAICompatibleClient(service);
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
  const service = getServiceByIdStmt.get(req.params.id) as any;
  if (!service) {
    res.status(404).json({ ok: false, error: '服务不存在' });
    return;
  }

  try {
    const client = await createOpenAICompatibleClient(service);
    const models = await client.models.list();
    const items = Array.isArray(models.data) ? models.data : [];
    const existingModels = getModelsByServiceIdStmt.all(service.id) as any[];
    const existingByName = new Map((existingModels as any[]).map((model) => [String(model.name).toLowerCase(), model]));
    const now = Date.now();

    for (const item of items) {
      const name = String(item.id || '').trim();
      if (!name) continue;
      const found = existingByName.get(name.toLowerCase());
      if (found) continue;

      insertModelStmt.run({
        id: randomUUID(),
        serviceId: service.id,
        alias: normalizeAlias(name, `model-${now}`),
        name,
        enabled: 1,
        isDefault: 0,
        createdAt: now,
        updatedAt: now,
      });
    }

    res.json({ ok: true, data: getAdminPayload(), loaded: items.length });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '加载模型失败' });
  }
});

app.post('/api/admin/models', (req, res) => {
  const body = req.body || {};
  const serviceId = String(body.serviceId || '').trim();
  if (!serviceId) {
    res.status(400).json({ ok: false, error: '缺少 serviceId' });
    return;
  }

  const service = getServiceByIdStmt.get(serviceId) as any;
  if (!service) {
    res.status(404).json({ ok: false, error: '服务不存在' });
    return;
  }

  const now = Date.now();
  const model = {
    id: randomUUID(),
    serviceId,
    alias: normalizeAlias(body.alias || body.name || 'ai', 'ai'),
    name: String(body.name || '').trim(),
    enabled: body.enabled === false ? 0 : 1,
    isDefault: body.isDefault ? 1 : 0,
    createdAt: now,
    updatedAt: now,
  };

  if (!model.name) {
    res.status(400).json({ ok: false, error: '模型名称不能为空' });
    return;
  }

  try {
    if (model.isDefault) {
      clearDefaultModelsStmt.run();
      const cfg = loadConfig();
      upsertConfig.run({ ...cfg, defaultModelAlias: model.alias });
    }
    insertModelStmt.run(model);
    res.json({ ok: true, data: getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '添加模型失败' });
  }
});

app.put('/api/admin/models/:id', (req, res) => {
  const current = getModelByIdStmt.get(req.params.id) as any;
  if (!current) {
    res.status(404).json({ ok: false, error: '模型不存在' });
    return;
  }

  const body = req.body || {};
  const next = {
    id: current.id,
    alias: normalizeAlias(body.alias ?? current.alias, current.alias),
    name: String(body.name ?? current.name).trim(),
    enabled: body.enabled === false ? 0 : 1,
    isDefault: body.isDefault ? 1 : 0,
    updatedAt: Date.now(),
  };

  try {
    if (next.isDefault) {
      clearDefaultModelsStmt.run();
      const cfg = loadConfig();
      upsertConfig.run({ ...cfg, defaultModelAlias: next.alias });
    }
    updateModelStmt.run(next);
    res.json({ ok: true, data: getAdminPayload() });
  } catch (error: any) {
    res.status(400).json({ ok: false, error: error?.message || '更新模型失败' });
  }
});

app.delete('/api/admin/models/:id', (req, res) => {
  const current = getModelByIdStmt.get(req.params.id) as any;
  if (!current) {
    res.status(404).json({ ok: false, error: '模型不存在' });
    return;
  }

  try {
    deleteModelStmt.run(current.id);

    if (current.isDefault) {
      chooseFallbackDefaultModel(current.id);
    }

    res.json({ ok: true, data: getAdminPayload() });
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
  }
});

const userAiContexts = new Map<string, Array<{ role: 'user' | 'assistant'; content: string }>>();
const onlineUsers = new Map<string, { senderId: string; senderName: string; senderAvatar?: string; isInvisible?: boolean }>();
const MAX_HISTORY = 15;

function serializeAttachment(attachment?: any) {
  return attachment ? JSON.stringify(attachment) : null;
}

function hydrateMessage(row: any) {
  if (!row?.attachment) return row;
  try {
    return { ...row, attachment: JSON.parse(row.attachment) };
  } catch {
    return { ...row, attachment: undefined };
  }
}

function saveMessage(message: any) {
  insertMsg.run(
    message.id,
    message.conversationId,
    message.conversationScope,
    message.senderId ?? null,
    message.senderType,
    message.senderName,
    message.senderAvatar ?? null,
    message.content,
    message.timestamp,
    message.isStreaming ? 1 : 0,
    serializeAttachment(message.attachment),
  );
}

function overwriteMessage(message: any) {
  updateMessageStmt.run(
    message.content,
    message.isStreaming ? 1 : 0,
    message.timestamp,
    message.senderName,
    message.senderAvatar ?? null,
    serializeAttachment(message.attachment),
    message.id,
  );
}

function broadcastOnlineCount() {
  io.emit('online_count', getVisibleOnlineUsers().length);
}

function getVisibleOnlineUsers() {
  const deduped = new Map<string, { senderId: string; senderName: string; senderAvatar?: string; isInvisible?: boolean }>();

  for (const user of onlineUsers.values()) {
    if (!user.senderId || user.isInvisible) continue;
    deduped.set(user.senderId, user);
  }

  return Array.from(deduped.values());
}

function broadcastOnlineUsers() {
  io.emit('online_users', getVisibleOnlineUsers());
}

function getUserAiContext(senderId: string) {
  if (!userAiContexts.has(senderId)) {
    userAiContexts.set(senderId, []);
  }
  return userAiContexts.get(senderId)!;
}

function pushUserAiContext(senderId: string, entry: { role: 'user' | 'assistant'; content: string }) {
  const context = getUserAiContext(senderId);
  context.push(entry);
  if (context.length > MAX_HISTORY) {
    context.shift();
  }
}

function getContextKey(senderId: string, modelAlias: string) {
  return `${senderId}::${modelAlias}`;
}

function resolveMentionedModel(rawContent: string) {
  const mention = String(rawContent || '').match(/^@([^\s]+)/);
  if (!mention) return null;

  const cfg = loadConfig();
  const token = String(mention[1] || '').trim().toLowerCase();
  const alias = normalizeAlias(mention[1], '');
  const defaultTokens = new Set([
    normalizeAlias(cfg.triggerPrefix || 'ai', 'ai'),
    String(cfg.triggerPrefix || '@AI').trim().replace(/^@+/, '').toLowerCase(),
    'ai',
    'ai助手',
    '星灵',
  ]);

  if (defaultTokens.has(token) || (alias && defaultTokens.has(alias))) {
    return (getDefaultModelStmt.get() as any) || null;
  }

  if (!alias) return null;
  return (getModelByAliasStmt.get(alias) as any) || null;
}

function stripLeadingMention(content: string) {
  return String(content || '')
    .trim()
    .replace(/^@[^\s]+\s*/, '')
    .trim();
}

function getConversationPreview(message: any) {
  const content = stripLeadingMention(message?.content || '');
  if (content) return content.slice(0, 60);

  if (message?.attachment?.name) {
    return `[附件] ${message.attachment.name}`;
  }

  return '';
}

function getConversationTitle(conversation: any, messages: any[]) {
  if (conversation?.title) return String(conversation.title);

  const source =
    messages.find((message) => message.senderType === 'user' && (stripLeadingMention(message.content) || message.attachment?.name)) ||
    messages.find((message) => getConversationPreview(message));

  if (!source) return conversation?.scope === 'public' ? '世界大厅' : '新建对话';
  return (stripLeadingMention(source.content) || source.attachment?.name || '新建对话').slice(0, 30);
}

function getConversationMessages(conversationId: string) {
  return (getMessagesByConversationStmt.all(conversationId) as any[]).map(hydrateMessage);
}

function buildConversationRecord(conversation: any, messages: any[]) {
  const latestMessage = [...messages].reverse().find((message) => getConversationPreview(message)) || messages[messages.length - 1];

  return {
    id: conversation.id,
    title: getConversationTitle(conversation, messages),
    scope: conversation.scope,
    description: conversation.description || '',
    lastMessage: getConversationPreview(latestMessage),
    timestamp: latestMessage?.timestamp || conversation.updatedAt || conversation.createdAt || Date.now(),
    messageCount: messages.length,
    readOnly: false,
    onlineCount: conversation.scope === 'public' ? getVisibleOnlineUsers().length : undefined,
    isDefault: !!conversation.isDefault,
  };
}

function getConversationOverview(ownerId: string) {
  const publicConversation = getPublicConversationStmt.get() as any;
  const publicMessages = getConversationMessages('public-lobby');
  const privateConversations = ownerId
    ? (getPrivateConversationsByOwnerStmt.all(ownerId) as any[]).map((conversation) =>
        buildConversationRecord(conversation, getConversationMessages(conversation.id))
      )
    : [];

  return {
    publicConversation: buildConversationRecord(publicConversation, publicMessages),
    privateConversations,
  };
}

function getConversationDetail(conversationId: string, ownerId: string) {
  const conversation = getConversationByIdStmt.get(conversationId) as any;
  if (!conversation) return null;
  if (conversation.scope === 'private' && conversation.ownerId !== ownerId) return null;

  const messages = getConversationMessages(conversationId);
  return {
    conversation: buildConversationRecord(conversation, messages),
    messages,
  };
}

function createPrivateConversation(ownerId: string, rawTitle?: string) {
  const now = Date.now();
  const existingCount = ownerId ? (getPrivateConversationsByOwnerStmt.all(ownerId) as any[]).length : 0;
  const conversation = {
    id: randomUUID(),
    ownerId,
    title: String(rawTitle || '').trim() || `新建对话 ${existingCount + 1}`,
    scope: 'private',
    description: '只有你和 AI 可见的专属对话。',
    isDefault: 0,
    createdAt: now,
    updatedAt: now,
  };

  insertConversationStmt.run(conversation);
  return buildConversationRecord(conversation, []);
}

function clearPrivateConversations(ownerId: string) {
  const privateConversations = getPrivateConversationsByOwnerStmt.all(ownerId) as any[];
  deleteMessagesByOwnerPrivateStmt.run(ownerId);
  deletePrivateConversationsByOwnerStmt.run(ownerId);

  for (const conversation of privateConversations) {
    for (const key of Array.from(userAiContexts.keys())) {
      if (key.startsWith(`${conversation.id}::`)) {
        userAiContexts.delete(key);
      }
    }
  }
}

function touchConversation(conversationId: string) {
  const conversation = getConversationByIdStmt.get(conversationId) as any;
  if (!conversation) return;

  updateConversationStmt.run({
    id: conversation.id,
    title: conversation.title,
    description: conversation.description || '',
    updatedAt: Date.now(),
  });
}

function getConversationContextKey(conversation: any, senderId: string, modelAlias: string) {
  if (conversation.scope === 'public') {
    return `${conversation.id}::${modelAlias}`;
  }
  return `${conversation.id}::${modelAlias}`;
}

function buildPublicAiMessages(conversationId: string) {
  const recentMessages = getConversationMessages(conversationId)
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

function buildPrivateAiMessages(conversationId: string, stopBeforeMessageId?: string) {
  const messages = getConversationMessages(conversationId)
    .filter((message) => message.senderType === 'user' || message.senderType === 'ai');

  const stopIndex = stopBeforeMessageId
    ? messages.findIndex((message) => message.id === stopBeforeMessageId)
    : -1;
  const relevantMessages =
    stopIndex >= 0
      ? messages.slice(0, stopIndex)
      : messages;

  return relevantMessages
    .map((message) => {
      if (message.senderType === 'ai') {
        return {
          role: 'assistant' as const,
          content: message.content,
        };
      }

      return {
        role: 'user' as const,
        content: message.content,
      };
    })
    .filter((message) => message.content);
}

async function streamAiReply(options: {
  conversation: any;
  senderId: string;
  cfg: any;
  targetModel: any;
  aiMsgId: string;
  contextMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  replaceExisting?: boolean;
  existingMessage?: any;
}) {
  const {
    conversation,
    senderId,
    cfg,
    targetModel,
    aiMsgId,
    contextMessages,
    replaceExisting = false,
    existingMessage,
  } = options;

  if (!replaceExisting) {
    emitToConversation(conversation, senderId, 'server_broadcast_message', {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      senderId: `ai:${targetModel.id}`,
      senderType: 'ai',
      senderName: '星灵 [AI]',
      senderAvatar: '',
      content: '',
      timestamp: Date.now(),
      isStreaming: true,
    });
  } else {
    emitToConversation(conversation, senderId, 'ai_stream_chunk', {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      chunk: '',
      isFinal: false,
      replace: false,
    });
  }

  try {
    const client = new OpenAI({
      apiKey: targetModel.apiKey || 'sk-fake',
      baseURL: targetModel.baseURL || 'https://api.openai.com/v1',
    });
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

      const filteredChunk = filter.filter(content);
      fullContent += content;
      emitToConversation(conversation, senderId, 'ai_stream_chunk', {
        id: aiMsgId,
        conversationId: conversation.id,
        conversationScope: conversation.scope,
        chunk: filteredChunk,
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
      senderType: 'ai',
      senderName: '星灵 [AI]',
      senderAvatar: '',
      content: filter.filter(fullContent),
      timestamp: existingMessage?.timestamp || Date.now(),
      isStreaming: false,
      attachment: undefined,
    };

    if (replaceExisting) {
      overwriteMessage(persistedMessage);
    } else {
      saveMessage(persistedMessage);
      touchConversation(conversation.id);
    }

    emitToConversation(conversation, senderId, 'ai_stream_chunk', {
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
      overwriteMessage({
        id: aiMsgId,
        conversationId: conversation.id,
        conversationScope: conversation.scope,
        senderId: existingMessage?.senderId || `ai:${targetModel.id}`,
        senderType: 'ai',
        senderName: '星灵 [AI]',
        senderAvatar: '',
        content: errorContent,
        timestamp: existingMessage?.timestamp || Date.now(),
        isStreaming: false,
        attachment: undefined,
      });
    }

    emitToConversation(conversation, senderId, 'ai_stream_chunk', {
      id: aiMsgId,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      chunk: errorContent,
      isFinal: true,
      replace: replaceExisting,
    });
  }
}

function getSocketIdsForUser(senderId: string) {
  return Array.from(onlineUsers.entries())
    .filter(([, user]) => user.senderId === senderId)
    .map(([socketId]) => socketId);
}

function emitToConversation(conversation: any, senderId: string, event: string, payload: any) {
  if (conversation.scope === 'public') {
    io.emit(event, payload);
    return;
  }

  const socketIds = getSocketIdsForUser(senderId);
  if (socketIds.length === 0) return;
  socketIds.forEach((socketId) => io.to(socketId).emit(event, payload));
}

io.on('connection', (socket) => {
  console.log('User connected:', socket.id);
  socket.emit('online_users', getVisibleOnlineUsers());
  broadcastOnlineUsers();
  broadcastOnlineCount();

  socket.on('disconnect', () => {
    onlineUsers.delete(socket.id);
    broadcastOnlineUsers();
    broadcastOnlineCount();
  });

  socket.on('client_send_message', async (data) => {
    const rawContent = String(data?.content || '');
    const senderId = String(data?.senderId || '').trim();
    const conversationId = String(data?.conversationId || '').trim() || 'public-lobby';
    const conversation = getConversationByIdStmt.get(conversationId) as any;
    if (!senderId || !conversation) return;
    if (conversation.scope === 'private' && conversation.ownerId !== senderId) return;

    const blockedWord = checkSensitiveWords(rawContent);
    if (blockedWord) {
      socket.emit('send_blocked', {
        word: blockedWord,
        reason: `内容包含违禁词“${blockedWord}”`,
      });
      return;
    }

    const cleanContent = filter.filter(rawContent);
    const newMessage: any = {
      ...data,
      conversationId: conversation.id,
      conversationScope: conversation.scope,
      content: cleanContent,
      id: uuidv4(),
      timestamp: Date.now(),
    };

    saveMessage(newMessage);
    touchConversation(conversation.id);
    emitToConversation(conversation, senderId, 'server_broadcast_message', newMessage);

    const cfg = loadConfig();
    const targetModel = conversation.scope === 'private'
      ? ((getDefaultModelStmt.get() as any) || null)
      : (cfg.enabled ? resolveMentionedModel(rawContent) : null);

    if (targetModel) {
      const mentionMatch = rawContent.match(/^@([^\s]+)/);
      const mentionToken = mentionMatch?.[0] || '@星灵';
      const aiInput = conversation.scope === 'public'
        ? (cleanContent.slice(mentionToken.length).trim() || cleanContent)
        : cleanContent;
      const aiMsgId = uuidv4();
      await streamAiReply({
        conversation,
        senderId,
        cfg,
        targetModel,
        aiMsgId,
        contextMessages: [
          { role: 'system', content: cfg.systemPrompt || '你是一个专业的AI助手。' },
          ...(conversation.scope === 'public'
            ? buildPublicAiMessages(conversation.id)
            : buildPrivateAiMessages(conversation.id))
        ],
      });
    }
  });

  socket.on('client_regenerate_ai_message', async (data) => {
    const senderId = String(data?.senderId || '').trim();
    const conversationId = String(data?.conversationId || '').trim();
    const targetMessageId = String(data?.messageId || '').trim();
    if (!senderId || !conversationId || !targetMessageId) return;

    const conversation = getConversationByIdStmt.get(conversationId) as any;
    if (!conversation || conversation.scope !== 'private' || conversation.ownerId !== senderId) return;

    const messages = getConversationMessages(conversation.id);
    const targetIndex = messages.findIndex((message) => message.id === targetMessageId);
    if (targetIndex <= 0) return;

    const targetMessage = messages[targetIndex];
    if (!targetMessage || targetMessage.senderType !== 'ai') return;

    const sourceMessageExists = [...messages.slice(0, targetIndex)].some((message) => message.senderType === 'user');
    if (!sourceMessageExists) return;

    const cfg = loadConfig();
    const targetModel = (getDefaultModelStmt.get() as any) || null;
    if (!targetModel) return;

    await streamAiReply({
      conversation,
      senderId,
      cfg,
      targetModel,
      aiMsgId: targetMessage.id,
      replaceExisting: true,
      existingMessage: targetMessage,
      contextMessages: [
        { role: 'system', content: cfg.systemPrompt || '你是一个专业的AI助手。' },
        ...buildPrivateAiMessages(conversation.id, targetMessage.id),
      ],
    });
  });

  socket.on('client_update_profile', (data) => {
    const senderId = String(data?.senderId || '').trim();
    const senderName = normalizeSenderName(data?.senderName || '');
    const senderAvatar = String(data?.senderAvatar || '').trim();
    const isInvisible = !!data?.isInvisible;
    if (!senderId || !senderName) return;

    try {
      onlineUsers.set(socket.id, { senderId, senderName, senderAvatar, isInvisible });
      updateSenderProfileById.run(senderName, senderAvatar || null, senderId);
      io.emit('profile_updated', { senderId, senderName, senderAvatar, isInvisible });
      broadcastOnlineUsers();
      broadcastOnlineCount();
    } catch (error) {
      console.error('profile update error:', error);
    }
  });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

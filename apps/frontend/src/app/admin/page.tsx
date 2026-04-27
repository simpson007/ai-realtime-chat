'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { getAccessToken } from '@/lib/auth';
import { buildBackendUrl, fetchCurrentUser } from '@/lib/backend';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Bot,
  Check,
  Edit3,
  Layers3,
  Loader2,
  MessagesSquare,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';

const PROVIDERS = [
  { id: 'openai', name: 'OpenAI' },
  { id: 'openai-response', name: 'OpenAI-Response' },
  { id: 'gemini', name: 'Gemini' },
  { id: 'anthropic', name: 'Anthropic' },
  { id: 'azure-openai', name: 'Azure OpenAI' },
  { id: 'new-api', name: 'New API' },
  { id: 'cherryin', name: 'CherryIN' },
  { id: 'ollama', name: 'Ollama' },
  { id: 'deepseek', name: 'DeepSeek' },
];

type ProviderDefault = { baseURL: string; model: string };

type GlobalConfig = {
  enabled: boolean;
  systemPrompt: string;
  temperature: number;
  triggerPrefix: string;
  defaultModelAlias: string;
};

type ModelConfig = {
  id: string;
  serviceId: string;
  alias: string;
  name: string;
  enabled: boolean;
  isDefault: boolean;
};

type ServiceConfig = {
  id: string;
  alias: string;
  name: string;
  provider: string;
  apiKey: string;
  baseURL: string;
  enabled: boolean;
  models: ModelConfig[];
};

type AdminPayload = {
  global: GlobalConfig;
  services: ServiceConfig[];
};

type RemoteModelOption = {
  id: string;
  alias: string;
  alreadyExists: boolean;
};

type AdminUser = {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  role: 'user' | 'admin';
  isInvisible: boolean;
  isBanned: boolean;
  bannedReason: string;
  isMuted: boolean;
  mutedReason: string;
  conversationCount: number;
  messageCount: number;
  lastSeenAt: string | null;
  createdAt: string;
};

type AdminMessage = {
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
  attachment?: {
    kind: 'image' | 'file';
    name: string;
  };
  conversationTitle: string;
  ownerId: string | null;
  ownerEmail: string;
};

type AdminConversation = {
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

type AdminTab = 'models' | 'users' | 'messages' | 'conversations';

const ADMIN_TOKEN_STORAGE_KEY = 'chat-admin-token';

const DEFAULT_GLOBAL: GlobalConfig = {
  enabled: true,
  systemPrompt: '你是一个专业的AI助手。',
  temperature: 0.7,
  triggerPrefix: '@惊蛰AI',
  defaultModelAlias: 'ai',
};

function normalizeAlias(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '');
}

function createDraftService(providerDefaults: Record<string, ProviderDefault>): ServiceConfig {
  const provider = 'openai';
  return {
    id: '',
    alias: 'openai',
    name: 'OpenAI',
    provider,
    apiKey: '',
    baseURL: providerDefaults[provider]?.baseURL || 'https://api.openai.com/v1',
    enabled: true,
    models: [],
  };
}

function buildServicePayload(service: ServiceConfig) {
  return {
    id: service.id,
    alias: service.alias,
    name: service.name,
    provider: service.provider,
    apiKey: service.apiKey,
    baseURL: service.baseURL,
    enabled: service.enabled,
  };
}

function formatDateTime(value?: string | number | null) {
  if (!value) return '暂无';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '暂无';
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminPage() {
  const router = useRouter();
  const authBootstrapStartedRef = useRef(false);
  const [activeTab, setActiveTab] = useState<AdminTab>('models');
  const [globalCfg, setGlobalCfg] = useState<GlobalConfig>(DEFAULT_GLOBAL);
  const [services, setServices] = useState<ServiceConfig[]>([]);
  const [providerDefaults, setProviderDefaults] = useState<Record<string, ProviderDefault>>({});
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [modelSearch, setModelSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [adminToken, setAdminToken] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [needsAuth, setNeedsAuth] = useState(false);
  const [pageAuthChecked, setPageAuthChecked] = useState(false);

  const [userSearch, setUserSearch] = useState('');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);

  const [messageSearch, setMessageSearch] = useState('');
  const [messageScope, setMessageScope] = useState<'all' | 'public' | 'private'>('all');
  const [messageSenderType, setMessageSenderType] = useState<'all' | 'user' | 'ai' | 'system'>('all');
  const [messages, setMessages] = useState<AdminMessage[]>([]);
  const [messagesLoaded, setMessagesLoaded] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [conversationSearch, setConversationSearch] = useState('');
  const [conversationScope, setConversationScope] = useState<'all' | 'public' | 'private'>('all');
  const [conversations, setConversations] = useState<AdminConversation[]>([]);
  const [conversationsLoaded, setConversationsLoaded] = useState(false);
  const [selectedConversation, setSelectedConversation] = useState<AdminConversation | null>(null);
  const [selectedConversationMessages, setSelectedConversationMessages] = useState<AdminMessage[]>([]);
  const [showServiceModal, setShowServiceModal] = useState(false);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [serviceDraft, setServiceDraft] = useState<ServiceConfig | null>(null);
  const [showAddModelModal, setShowAddModelModal] = useState(false);
  const [showLoadModelsModal, setShowLoadModelsModal] = useState(false);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [manualModelDraft, setManualModelDraft] = useState({
    name: '',
    alias: '',
    enabled: true,
    isDefault: false,
  });
  const [remoteModelOptions, setRemoteModelOptions] = useState<RemoteModelOption[]>([]);
  const [selectedRemoteModelIds, setSelectedRemoteModelIds] = useState<string[]>([]);
  const [modelLibraryKeyword, setModelLibraryKeyword] = useState('');
  const [modelLibraryError, setModelLibraryError] = useState('');
  const [testingModelId, setTestingModelId] = useState<string | null>(null);

  const authorizedFetch = async (input: string, init: RequestInit = {}, tokenOverride?: string) => {
    const headers = new Headers(init.headers || {});
    const nextToken = tokenOverride ?? adminToken;
    if (nextToken) {
      headers.set('X-Admin-Token', nextToken);
    }
    const accessToken = await getAccessToken();
    if (accessToken) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }

    const res = await fetch(buildBackendUrl(input), {
      ...init,
      headers,
    });

    if (res.status === 401) {
      setNeedsAuth(true);
      throw new Error('需要管理员口令');
    }

    return res;
  };

  const fetchAdminData = async (tokenOverride?: string) => {
    const [cfgRes, provRes] = await Promise.all([
      authorizedFetch('/api/admin/config', {}, tokenOverride),
      authorizedFetch('/api/admin/providers', {}, tokenOverride),
    ]);
    if (!cfgRes.ok || !provRes.ok) {
      throw new Error('加载配置失败');
    }
    const payload: AdminPayload = await cfgRes.json();
    const providers = await provRes.json();
    setGlobalCfg(payload.global || DEFAULT_GLOBAL);
    setServices(payload.services || []);
    setProviderDefaults(providers || {});
    setSelectedServiceId((prev) => prev || payload.services?.[0]?.id || '');
  };

  const fetchUsers = async (search = userSearch, tokenOverride?: string) => {
    setBusyKey('load-users');
    try {
      const query = new URLSearchParams();
      if (search.trim()) query.set('search', search.trim());
      const res = await authorizedFetch(`/api/admin/users?${query.toString()}`, {}, tokenOverride);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '加载用户失败');
      setUsers(data.users || []);
      setUsersLoaded(true);
    } catch (error: any) {
      showToast('err', error?.message || '加载用户失败');
    } finally {
      setBusyKey((current) => (current === 'load-users' ? null : current));
    }
  };

  const fetchMessages = async (
    filters: {
      search?: string;
      scope?: 'all' | 'public' | 'private';
      senderType?: 'all' | 'user' | 'ai' | 'system';
    } = {},
    tokenOverride?: string,
  ) => {
    setBusyKey('load-messages');
    try {
      const query = new URLSearchParams();
      const nextSearch = filters.search ?? messageSearch;
      const nextScope = filters.scope ?? messageScope;
      const nextSenderType = filters.senderType ?? messageSenderType;

      if (nextSearch.trim()) query.set('search', nextSearch.trim());
      if (nextScope !== 'all') query.set('scope', nextScope);
      if (nextSenderType !== 'all') query.set('senderType', nextSenderType);

      const res = await authorizedFetch(`/api/admin/messages?${query.toString()}`, {}, tokenOverride);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '加载消息失败');
      setMessages(data.messages || []);
      setSelectedMessageIds([]);
      setMessagesLoaded(true);
    } catch (error: any) {
      showToast('err', error?.message || '加载消息失败');
    } finally {
      setBusyKey((current) => (current === 'load-messages' ? null : current));
    }
  };

  const fetchConversations = async (
    filters: {
      search?: string;
      scope?: 'all' | 'public' | 'private';
    } = {},
    tokenOverride?: string,
  ) => {
    setBusyKey('load-conversations');
    try {
      const query = new URLSearchParams();
      const nextSearch = filters.search ?? conversationSearch;
      const nextScope = filters.scope ?? conversationScope;
      if (nextSearch.trim()) query.set('search', nextSearch.trim());
      if (nextScope !== 'all') query.set('scope', nextScope);

      const res = await authorizedFetch(`/api/admin/conversations?${query.toString()}`, {}, tokenOverride);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '加载会话审计失败');
      setConversations(data.conversations || []);
      setConversationsLoaded(true);
    } catch (error: any) {
      showToast('err', error?.message || '加载会话审计失败');
    } finally {
      setBusyKey((current) => (current === 'load-conversations' ? null : current));
    }
  };

  const fetchConversationDetail = async (conversationId: string, tokenOverride?: string) => {
    setBusyKey(`conversation:${conversationId}`);
    try {
      const res = await authorizedFetch(`/api/admin/conversations/${conversationId}/messages`, {}, tokenOverride);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '加载会话详情失败');
      setSelectedConversation(data.conversation || null);
      setSelectedConversationMessages(data.messages || []);
    } catch (error: any) {
      showToast('err', error?.message || '加载会话详情失败');
    } finally {
      setBusyKey((current) => (current === `conversation:${conversationId}` ? null : current));
    }
  };

  useEffect(() => {
    if (authBootstrapStartedRef.current) return;
    authBootstrapStartedRef.current = true;

    (async () => {
      try {
        const accessToken = await getAccessToken();
        if (!accessToken) {
          router.replace('/admin/login?next=/admin');
          return;
        }

        const currentUser = await fetchCurrentUser(accessToken);
        if (currentUser.profile.role !== 'admin') {
          router.replace('/');
          return;
        }

        setPageAuthChecked(true);
      } catch {
        router.replace('/admin/login?next=/admin');
      }
    })();
  }, [router]);

  useEffect(() => {
    if (!pageAuthChecked) return;
    const storedToken =
      typeof window === 'undefined' ? '' : window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || '';
    setAdminToken(storedToken);
    setTokenInput(storedToken);

    (async () => {
      try {
        await fetchAdminData(storedToken);
      } catch (error: any) {
        if (error?.message !== '需要管理员口令') {
          setToast({ type: 'err', msg: error?.message || '加载配置失败，请确认后端已启动' });
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [pageAuthChecked]);

  useEffect(() => {
    if (loading || needsAuth) return;
    if (activeTab === 'users' && !usersLoaded) {
      void fetchUsers();
    }
    if (activeTab === 'messages' && !messagesLoaded) {
      void fetchMessages();
    }
    if (activeTab === 'conversations' && !conversationsLoaded) {
      void fetchConversations();
    }
  }, [activeTab, loading, needsAuth, usersLoaded, messagesLoaded, conversationsLoaded]);

  const filteredServices = useMemo(() => {
    const keyword = modelSearch.trim().toLowerCase();
    if (!keyword) return services;
    return services.filter((service) => {
      const modelHit = service.models.some((model) =>
        `${model.name} ${model.alias}`.toLowerCase().includes(keyword),
      );
      return (
        `${service.name} ${service.alias} ${service.provider}`.toLowerCase().includes(keyword) ||
        modelHit
      );
    });
  }, [modelSearch, services]);

  const selectedService = services.find((service) => service.id === selectedServiceId) || null;
  const allModels = services.flatMap((service) => service.models);
  const filteredRemoteModelOptions = useMemo(() => {
    const keyword = modelLibraryKeyword.trim().toLowerCase();
    if (!keyword) return remoteModelOptions;
    const keywords = keyword.split(/\s+/).filter(Boolean);
    return remoteModelOptions.filter((item) => {
      const haystack = `${item.id} ${item.alias}`.toLowerCase();
      return keywords.every((part) => haystack.includes(part));
    });
  }, [modelLibraryKeyword, remoteModelOptions]);

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    window.setTimeout(() => setToast(null), 2800);
  };

  const replaceFromPayload = (payload: AdminPayload) => {
    setGlobalCfg(payload.global || DEFAULT_GLOBAL);
    setServices(payload.services || []);
    setSelectedServiceId((prev) => {
      if (payload.services?.some((service) => service.id === prev)) return prev;
      return payload.services?.[0]?.id || '';
    });
  };

  const handleAdminUnlock = async () => {
    const nextToken = tokenInput.trim();
    setBusyKey('admin-auth');
    try {
      await fetchAdminData(nextToken);
      if (activeTab === 'users') {
        await fetchUsers(userSearch, nextToken);
      }
      if (activeTab === 'messages') {
        await fetchMessages({
          search: messageSearch,
          scope: messageScope,
          senderType: messageSenderType,
        }, nextToken);
      }
      if (activeTab === 'conversations') {
        await fetchConversations({
          search: conversationSearch,
          scope: conversationScope,
        }, nextToken);
      }
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, nextToken);
      }
      setAdminToken(nextToken);
      setNeedsAuth(false);
      showToast('ok', '管理员口令验证通过');
    } catch (error: any) {
      showToast('err', error?.message || '管理员口令验证失败');
    } finally {
      setBusyKey(null);
    }
  };

  const updateUser = (userId: string, patch: Partial<AdminUser>) => {
    setUsers((prev) => prev.map((user) => (user.id === userId ? { ...user, ...patch } : user)));
  };

  const updateMessage = (messageId: string, patch: Partial<AdminMessage>) => {
    setMessages((prev) => prev.map((message) => (message.id === messageId ? { ...message, ...patch } : message)));
  };

  const toggleMessageSelection = (messageId: string, checked: boolean) => {
    setSelectedMessageIds((prev) =>
      checked ? [...prev, messageId] : prev.filter((id) => id !== messageId),
    );
  };

  const saveGlobal = async () => {
    setBusyKey('save-global');
    try {
      const res = await authorizedFetch('/api/admin/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(globalCfg),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存全局设置失败');
      replaceFromPayload(data.data);
      showToast('ok', '全局设置已保存');
    } catch (error: any) {
      showToast('err', error?.message || '保存失败');
    } finally {
      setBusyKey(null);
    }
  };

  const saveServiceDraft = async () => {
    if (!serviceDraft) return;
    const serviceId = editingServiceId || serviceDraft.id || '';
    const isEditing = !!serviceId;
    setBusyKey(isEditing ? `save-service:${serviceId}` : 'create-service');
    try {
      const res = await authorizedFetch(isEditing ? `/api/admin/services/${serviceId}` : '/api/admin/services', {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildServicePayload(serviceDraft)),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || (isEditing ? '保存服务失败' : '新增服务失败'));
      replaceFromPayload(data.data);
      if (!isEditing && data.serviceId) {
        setSelectedServiceId(data.serviceId);
      }
      setShowServiceModal(false);
      setEditingServiceId(null);
      setServiceDraft(null);
      showToast('ok', isEditing ? '服务配置已保存' : '已新增模型服务');
    } catch (error: any) {
      showToast('err', error?.message || (isEditing ? '保存失败' : '新增失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const openCreateServiceModal = () => {
    setEditingServiceId(null);
    setServiceDraft(createDraftService(providerDefaults));
    setShowServiceModal(true);
  };

  const openEditServiceModal = () => {
    if (!selectedService) return;
    setEditingServiceId(selectedService.id);
    setServiceDraft({
      ...selectedService,
      apiKey: '',
      models: selectedService.models,
    });
    setShowServiceModal(true);
  };

  const updateServiceDraft = (patch: Partial<ServiceConfig>) => {
    setServiceDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const toggleServiceEnabled = async (service: ServiceConfig, enabled: boolean) => {
    setBusyKey(`toggle-service:${service.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/services/${service.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...service,
          enabled,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '更新服务失败');
      replaceFromPayload(data.data);
      showToast('ok', `${service.name} 已${enabled ? '启用' : '停用'}`);
    } catch (error: any) {
      showToast('err', error?.message || '更新服务失败');
    } finally {
      setBusyKey(null);
    }
  };

  const checkService = async () => {
    if (!selectedService) return;
    setBusyKey(`check:${selectedService.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/services/${selectedService.id}/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selectedService),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '检测失败');
      showToast('ok', `检测成功，发现 ${data.modelCount} 个模型`);
    } catch (error: any) {
      showToast('err', error?.message || '检测失败');
    } finally {
      setBusyKey(null);
    }
  };

  const loadModels = async () => {
    if (!selectedService) return;
    setBusyKey(`load-models:${selectedService.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/services/${selectedService.id}/load-models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selectedService),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '加载模型失败');
      setModelLibraryError('');
      setModelLibraryKeyword('');
      setRemoteModelOptions(data.models || []);
      setSelectedRemoteModelIds((data.models || []).filter((item: RemoteModelOption) => !item.alreadyExists).map((item: RemoteModelOption) => item.id));
      setShowLoadModelsModal(true);
    } catch (error: any) {
      showToast('err', error?.message || '加载模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  const createManualModel = async () => {
    if (!selectedService) return;
    const actionKey = editingModelId ? `edit-model:${editingModelId}` : `add-model:${selectedService.id}`;
    setBusyKey(actionKey);
    try {
      const payload = {
        serviceId: selectedService.id,
        name: manualModelDraft.name.trim(),
        alias: normalizeAlias(manualModelDraft.alias || manualModelDraft.name) || normalizeAlias(selectedService.alias || selectedService.name || 'ai'),
        enabled: manualModelDraft.enabled,
        isDefault: manualModelDraft.isDefault,
      };
      if (!payload.name) throw new Error('请先填写模型名称');
      const res = await authorizedFetch(editingModelId ? `/api/admin/models/${editingModelId}` : '/api/admin/models', {
        method: editingModelId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || (editingModelId ? '更新模型失败' : '添加模型失败'));
      replaceFromPayload(data.data);
      setShowAddModelModal(false);
      setEditingModelId(null);
      setManualModelDraft({
        name: '',
        alias: '',
        enabled: true,
        isDefault: false,
      });
      setRemoteModelOptions([]);
      setModelLibraryKeyword('');
      setModelLibraryError('');
      showToast('ok', editingModelId ? '模型已更新' : '已新增模型');
    } catch (error: any) {
      showToast('err', error?.message || (editingModelId ? '更新模型失败' : '添加模型失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const openAddModelModal = () => {
    if (!selectedService) return;
    setEditingModelId(null);
    setManualModelDraft({
      name: selectedService.models.length === 0 ? providerDefaults[selectedService.provider]?.model || '' : '',
      alias: selectedService.models.length === 0 ? normalizeAlias(selectedService.alias || selectedService.name || 'ai') : '',
      enabled: true,
      isDefault: selectedService.models.length === 0,
    });
    setRemoteModelOptions([]);
    setModelLibraryKeyword('');
    setModelLibraryError('');
    setShowAddModelModal(true);
  };

  const openEditModelModal = (model: ModelConfig) => {
    setEditingModelId(model.id);
    setManualModelDraft({
      name: model.name,
      alias: model.alias,
      enabled: model.enabled,
      isDefault: model.isDefault,
    });
    setRemoteModelOptions([]);
    setModelLibraryKeyword('');
    setModelLibraryError('');
    setShowAddModelModal(true);
  };

  const fetchModelLibrary = async () => {
    if (!selectedService) return;
    setBusyKey(`fetch-library:${selectedService.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/services/${selectedService.id}/load-models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selectedService),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '获取模型列表失败');
      setRemoteModelOptions(data.models || []);
      setModelLibraryError((data.models || []).length === 0 ? '未找到可用模型' : '');
      if ((data.models || []).length > 0) {
        showToast('ok', `已获取 ${(data.models || []).length} 个远端模型`);
      }
    } catch (error: any) {
      setModelLibraryError(error?.message || '获取模型列表失败，请检查 API 配置');
    } finally {
      setBusyKey(null);
    }
  };

  const selectRemoteModelForDraft = (item: RemoteModelOption) => {
    setManualModelDraft((prev) => ({
      ...prev,
      name: item.id,
      alias: prev.alias || item.alias,
    }));
  };

  const importSelectedModels = async () => {
    if (!selectedService) return;
    const nextIds = selectedRemoteModelIds.filter(Boolean);
    if (nextIds.length === 0) {
      showToast('err', '请至少勾选一个模型');
      return;
    }
    setBusyKey(`import-models:${selectedService.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/services/${selectedService.id}/load-models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...selectedService,
          modelIds: nextIds,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '导入模型失败');
      replaceFromPayload(data.data);
      setShowLoadModelsModal(false);
      setRemoteModelOptions([]);
      setSelectedRemoteModelIds([]);
      showToast('ok', `已导入 ${data.loaded} 个模型${data.skipped ? `，跳过 ${data.skipped} 个已存在模型` : ''}`);
    } catch (error: any) {
      showToast('err', error?.message || '导入模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  const toggleRemoteModel = (modelId: string, checked: boolean) => {
    setSelectedRemoteModelIds((prev) =>
      checked ? Array.from(new Set([...prev, modelId])) : prev.filter((item) => item !== modelId),
    );
  };

  const toggleModelEnabled = async (model: ModelConfig, enabled: boolean) => {
    setBusyKey(`toggle-model:${model.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/models/${model.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...model,
          enabled,
          isDefault: model.isDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '更新模型失败');
      replaceFromPayload(data.data);
      showToast('ok', `${model.name} 已${enabled ? '启用' : '停用'}`);
    } catch (error: any) {
      showToast('err', error?.message || '更新模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  const setModelAsDefault = async (model: ModelConfig) => {
    setBusyKey(`default-model:${model.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/models/${model.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...model,
          enabled: true,
          isDefault: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '设置默认模型失败');
      replaceFromPayload(data.data);
      showToast('ok', `${model.name} 已设为默认模型`);
    } catch (error: any) {
      showToast('err', error?.message || '设置默认模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  const testModel = async (model: ModelConfig) => {
    setTestingModelId(model.id);
    try {
      const res = await authorizedFetch(`/api/admin/models/${model.id}/test`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '模型测试失败');
      showToast('ok', `${model.name} 测试成功`);
    } catch (error: any) {
      showToast('err', error?.message || '模型测试失败');
    } finally {
      setTestingModelId(null);
    }
  };

  const deleteModel = async (model: ModelConfig) => {
    if (!selectedService) return;
    const confirmed = window.confirm(`确认删除模型“${model.name}”吗？`);
    if (!confirmed) return;

    setBusyKey(`delete-model:${model.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/models/${model.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '删除模型失败');
      replaceFromPayload(data.data);
      showToast('ok', `模型 ${model.name} 已删除`);
    } catch (error: any) {
      showToast('err', error?.message || '删除模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  const saveUserProfile = async (user: AdminUser) => {
    setBusyKey(`save-user:${user.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: user.role,
          isInvisible: user.isInvisible,
          displayName: user.displayName,
          isBanned: user.isBanned,
          bannedReason: user.bannedReason,
          isMuted: user.isMuted,
          mutedReason: user.mutedReason,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存用户失败');
      showToast('ok', `${user.displayName} 的权限已更新`);
      await fetchUsers(userSearch);
    } catch (error: any) {
      showToast('err', error?.message || '保存用户失败');
    } finally {
      setBusyKey(null);
    }
  };

  const saveAdminMessage = async (message: AdminMessage) => {
    setBusyKey(`save-message:${message.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/messages/${message.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: message.content }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存消息失败');
      updateMessage(message.id, {
        content: data.message.content,
        isStreaming: data.message.isStreaming,
      });
      showToast('ok', '消息内容已更新');
    } catch (error: any) {
      showToast('err', error?.message || '保存消息失败');
    } finally {
      setBusyKey(null);
    }
  };

  const deleteAdminMessage = async (message: AdminMessage) => {
    const confirmed = window.confirm(`确认删除“${message.senderName}”的这条消息吗？`);
    if (!confirmed) return;

    setBusyKey(`delete-message:${message.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/messages/${message.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '删除消息失败');
      setMessages((prev) => prev.filter((item) => item.id !== message.id));
      showToast('ok', '消息已删除');
    } catch (error: any) {
      showToast('err', error?.message || '删除消息失败');
    } finally {
      setBusyKey(null);
    }
  };

  const bulkDeleteMessages = async () => {
    if (selectedMessageIds.length === 0) return;
    const confirmed = window.confirm(`确认批量删除 ${selectedMessageIds.length} 条消息吗？`);
    if (!confirmed) return;

    setBusyKey('bulk-delete-messages');
    try {
      const res = await authorizedFetch('/api/admin/messages/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedMessageIds }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '批量删除消息失败');
      setMessages((prev) => prev.filter((message) => !selectedMessageIds.includes(message.id)));
      setSelectedMessageIds([]);
      showToast('ok', `已删除 ${data.deleted} 条消息`);
    } catch (error: any) {
      showToast('err', error?.message || '批量删除消息失败');
    } finally {
      setBusyKey(null);
    }
  };

  const clearPublicMessages = async () => {
    const confirmed = window.confirm('确认清空世界大厅的全部消息吗？此操作不会影响私有会话，但无法撤销。');
    if (!confirmed) return;

    const publicMessageIds = messages
      .filter((message) => message.conversationScope === 'public')
      .map((message) => message.id);

    setBusyKey('clear-public-messages');
    try {
      const res = await authorizedFetch('/api/admin/messages/clear-public', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '清空世界大厅消息失败');

      setMessages((prev) => prev.filter((message) => message.conversationScope !== 'public'));
      setSelectedMessageIds((prev) => prev.filter((id) => !publicMessageIds.includes(id)));
      showToast('ok', `已清空 ${data.deleted || 0} 条世界大厅消息`);
    } catch (error: any) {
      showToast('err', error?.message || '清空世界大厅消息失败');
    } finally {
      setBusyKey(null);
    }
  };

  const providerName = (providerId: string) =>
    PROVIDERS.find((item) => item.id === providerId)?.name || providerId;

  if (!pageAuthChecked || loading) {
    return <div className="min-h-screen flex items-center justify-center bg-[#f8fafc] text-slate-500">加载中...</div>;
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(99,102,241,0.12),_transparent_32%),linear-gradient(180deg,#f8fafc_0%,#eef6ff_100%)] px-4 py-8 md:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="rounded-[1.6rem] bg-gradient-to-br from-indigo-600 to-violet-600 p-4 text-white shadow-lg">
              <Sparkles size={28} />
            </div>
            <div>
              <h1 className="text-4xl font-black tracking-tight text-slate-900">AI 助手管理</h1>
              <p className="mt-1 text-base text-slate-500">模型配置、用户权限、消息管理都集中在这里处理</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 rounded-[1.4rem] border border-white/70 bg-white/85 p-2 shadow-[0_20px_40px_rgba(15,23,42,0.06)]">
            <AdminTabButton
              active={activeTab === 'models'}
              icon={<Layers3 size={16} />}
              label="模型配置"
              onClick={() => setActiveTab('models')}
            />
            <AdminTabButton
              active={activeTab === 'users'}
              icon={<Users size={16} />}
              label="用户管理"
              onClick={() => setActiveTab('users')}
            />
            <AdminTabButton
              active={activeTab === 'messages'}
              icon={<MessagesSquare size={16} />}
              label="消息管理"
              onClick={() => setActiveTab('messages')}
            />
            <AdminTabButton
              active={activeTab === 'conversations'}
              icon={<Shield size={16} />}
              label="会话审计"
              onClick={() => setActiveTab('conversations')}
            />
          </div>
        </div>

        {activeTab === 'models' && (
          <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
            <section className="rounded-[2rem] border border-white/70 bg-white/80 p-5 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
              <div className="mb-4 flex items-center gap-3">
                <div className="rounded-2xl bg-emerald-50 p-3 text-emerald-600">
                  <Layers3 size={20} />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">模型服务</h2>
                  <p className="text-sm text-slate-500">管理不同平台与模型组</p>
                </div>
              </div>

              <label className="mb-4 flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                <Search size={18} className="text-slate-400" />
                <input
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="搜索模型平台或模型别名..."
                  className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
                />
              </label>

              <div className="space-y-3">
                {filteredServices.map((service) => (
                  <div
                    key={service.id}
                    onClick={() => setSelectedServiceId(service.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedServiceId(service.id);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className={`w-full rounded-[1.4rem] border px-4 py-4 text-left transition ${
                      selectedServiceId === service.id
                        ? 'border-emerald-300 bg-emerald-50/80 shadow-sm'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-lg font-bold text-slate-900">{service.name}</div>
                        <div className="mt-1 text-xs text-slate-500">
                          @{service.alias} · {providerName(service.provider)}
                        </div>
                      </div>
                      <Switch checked={service.enabled} readOnly />
                    </div>
                    <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                      <span>{service.models.length} 个模型</span>
                      <span>{service.models.filter((model) => model.enabled).length} 个已启用</span>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={openCreateServiceModal}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-[1.2rem] border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                <Plus size={16} />
                添加服务
              </button>
            </section>

            <section className="space-y-6">
              <div className="rounded-[2rem] border border-white/70 bg-white/85 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
                <div className="mb-5 flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-bold text-slate-900">全局设置</h2>
                    <p className="mt-1 text-sm text-slate-500">控制默认入口、系统提示词和默认模型</p>
                  </div>
                  <Switch
                    checked={globalCfg.enabled}
                    onChange={(checked) => setGlobalCfg((prev) => ({ ...prev, enabled: checked }))}
                  />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="默认触发词">
                    <input
                      value={globalCfg.triggerPrefix}
                      onChange={(e) => setGlobalCfg((prev) => ({ ...prev, triggerPrefix: e.target.value }))}
                      className="input-base"
                      placeholder="@惊蛰AI"
                    />
                  </Field>
                  <Field label="默认模型别名">
                    <select
                      value={globalCfg.defaultModelAlias}
                      onChange={(e) => setGlobalCfg((prev) => ({ ...prev, defaultModelAlias: e.target.value }))}
                      className="input-base"
                      disabled={allModels.length === 0}
                    >
                      {allModels.length === 0 && (
                        <option value={globalCfg.defaultModelAlias}>请先添加可用模型</option>
                      )}
                      {allModels.map((model) => (
                        <option key={model.id} value={model.alias}>
                          @{model.alias} · {model.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>

                <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
                  <Field label="系统提示词">
                    <textarea
                      value={globalCfg.systemPrompt}
                      onChange={(e) => setGlobalCfg((prev) => ({ ...prev, systemPrompt: e.target.value }))}
                      rows={4}
                      className="input-base resize-none"
                    />
                  </Field>
                  <Field label={`Temperature (${globalCfg.temperature.toFixed(1)})`}>
                    <div className="rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-5">
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.1}
                        value={globalCfg.temperature}
                        onChange={(e) =>
                          setGlobalCfg((prev) => ({ ...prev, temperature: Number.parseFloat(e.target.value) }))
                        }
                        className="w-full accent-emerald-500"
                      />
                      <p className="mt-3 text-xs leading-5 text-slate-500">
                        `@惊蛰AI` 将走默认模型，`@模型别名` 将直连对应模型。
                      </p>
                    </div>
                  </Field>
                </div>

                <div className="mt-5 flex justify-end">
                  <ActionButton
                    busy={busyKey === 'save-global'}
                    icon={<Save size={16} />}
                    onClick={saveGlobal}
                  >
                    保存全局设置
                  </ActionButton>
                </div>
              </div>

              {selectedService ? (
                <div className="rounded-[2rem] border border-white/70 bg-white/85 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
                  <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-3">
                        <h2 className="text-2xl font-bold text-slate-900">{selectedService.name}</h2>
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">
                          @{selectedService.alias}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-slate-500">
                        {providerName(selectedService.provider)} · 一个服务下可配置多个模型，通过不同 `@别名` 调用
                      </p>
                    </div>
                    <Switch
                      checked={selectedService.enabled}
                      onChange={(checked) => toggleServiceEnabled(selectedService, checked)}
                    />
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-4">
                      <div className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">服务别名</div>
                      <div className="mt-2 text-base font-semibold text-slate-900">@{selectedService.alias}</div>
                    </div>
                    <div className="rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-4">
                      <div className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">供应商</div>
                      <div className="mt-2 text-base font-semibold text-slate-900">{providerName(selectedService.provider)}</div>
                    </div>
                    <div className="rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-4 md:col-span-2">
                      <div className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">API 地址</div>
                      <div className="mt-2 break-all font-mono text-sm text-slate-700">{selectedService.baseURL || '未配置'}</div>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                    <div className="text-sm text-slate-500">建议先检测服务，再加载模型列表。</div>
                    <div className="flex flex-wrap gap-3">
                      <GhostButton
                        icon={<Edit3 size={16} />}
                        onClick={openEditServiceModal}
                      >
                        编辑服务
                      </GhostButton>
                      <GhostButton
                        busy={busyKey === `check:${selectedService.id}`}
                        icon={<Check size={16} />}
                        onClick={checkService}
                      >
                        检测连接
                      </GhostButton>
                      <GhostButton
                        busy={busyKey === `load-models:${selectedService.id}`}
                        icon={<RefreshCw size={16} />}
                        onClick={loadModels}
                      >
                        加载模型
                      </GhostButton>
                    </div>
                  </div>

                  <div className="mt-8">
                    <div className="mb-4 flex items-center justify-between gap-3">
                      <div>
                        <h3 className="text-xl font-bold text-slate-900">模型列表</h3>
                        <p className="mt-1 text-sm text-slate-500">启用后可通过 `@模型别名` 使用，对默认模型也支持 `@惊蛰AI`。</p>
                      </div>
                      <GhostButton
                        busy={busyKey === `add-model:${selectedService.id}`}
                        icon={<Plus size={16} />}
                        onClick={openAddModelModal}
                      >
                        添加模型
                      </GhostButton>
                    </div>

                    <div className="space-y-3">
                      {selectedService.models.map((model) => (
                        <div key={model.id} className="rounded-[1.4rem] border border-slate-200 bg-slate-50/70 p-4">
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate text-base font-bold text-slate-900">{model.name}</span>
                                <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-500">
                                  @{model.alias}
                                </span>
                                {model.isDefault && (
                                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700">
                                    默认模型
                                  </span>
                                )}
                                {!model.enabled && (
                                  <span className="rounded-full bg-slate-200 px-3 py-1 text-xs font-semibold text-slate-600">
                                    已停用
                                  </span>
                                )}
                              </div>
                              <div className="mt-2 text-xs text-slate-500">
                                使用方式：`@{model.alias}`；默认触发词 `{globalCfg.triggerPrefix}` 会路由到默认模型。
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                              <div className="min-w-[76px]">
                                <label className="mb-2 block text-sm font-semibold text-slate-700">启用</label>
                                <Switch
                                  checked={model.enabled}
                                  onChange={(checked) => toggleModelEnabled(model, checked)}
                                />
                              </div>
                              {!model.isDefault && (
                                <GhostButton
                                  busy={busyKey === `default-model:${model.id}`}
                                  icon={<Check size={16} />}
                                  onClick={() => setModelAsDefault(model)}
                                >
                                  设为默认
                                </GhostButton>
                              )}
                              <GhostButton
                                busy={testingModelId === model.id}
                                icon={<RefreshCw size={16} />}
                                onClick={() => testModel(model)}
                              >
                                测试
                              </GhostButton>
                              <GhostButton
                                icon={<Edit3 size={16} />}
                                onClick={() => openEditModelModal(model)}
                              >
                                编辑
                              </GhostButton>
                              <GhostButton
                                busy={busyKey === `delete-model:${model.id}`}
                                icon={<Trash2 size={16} />}
                                onClick={() => deleteModel(model)}
                              >
                                删除
                              </GhostButton>
                            </div>
                          </div>
                        </div>
                      ))}

                      {selectedService.models.length === 0 && (
                        <div className="rounded-[1.4rem] border border-dashed border-slate-300 bg-slate-50 px-5 py-8 text-center text-sm text-slate-500">
                          还没有模型，先点击“加载模型”或手动“添加模型”。
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-[2rem] border border-white/70 bg-white/85 p-10 text-center shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
                  <Bot size={36} className="mx-auto text-slate-300" />
                  <div className="mt-4 text-lg font-semibold text-slate-700">先选择一个模型服务</div>
                  <div className="mt-1 text-sm text-slate-500">你也可以直接新增一个服务开始配置。</div>
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'users' && (
          <section className="rounded-[2rem] border border-white/70 bg-white/85 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-900">用户管理</h2>
                <p className="mt-1 text-sm text-slate-500">查看账号使用情况，分配管理员权限，控制隐身状态。</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <label className="flex min-w-[260px] items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <Search size={18} className="text-slate-400" />
                  <input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void fetchUsers();
                      }
                    }}
                    placeholder="搜索邮箱或昵称..."
                    className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
                  />
                </label>
                <GhostButton
                  busy={busyKey === 'load-users'}
                  icon={<RefreshCw size={16} />}
                  onClick={() => fetchUsers()}
                >
                  刷新列表
                </GhostButton>
              </div>
            </div>

            <div className="mt-6 grid gap-4">
              {users.map((user) => (
                <div key={user.id} className="rounded-[1.4rem] border border-slate-200 bg-slate-50/80 p-5">
                  <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_180px_120px_120px_minmax(0,1fr)_auto]">
                    <div className="space-y-3">
                      <Field label="显示名称">
                        <input
                          value={user.displayName}
                          onChange={(e) => updateUser(user.id, { displayName: e.target.value })}
                          className="input-base bg-white"
                        />
                      </Field>
                      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
                        <div className="font-semibold text-slate-900">{user.email}</div>
                        <div className="mt-1 break-all text-xs text-slate-500">用户 ID：{user.id}</div>
                      </div>
                    </div>

                    <Field label="角色">
                      <select
                        value={user.role}
                        onChange={(e) => updateUser(user.id, { role: e.target.value as 'user' | 'admin' })}
                        className="input-base bg-white"
                      >
                        <option value="user">普通用户</option>
                        <option value="admin">管理员</option>
                      </select>
                    </Field>

                    <div>
                      <label className="mb-2 block text-sm font-semibold text-slate-700">隐身</label>
                      <Switch
                        checked={user.isInvisible}
                        onChange={(checked) => updateUser(user.id, { isInvisible: checked })}
                      />
                    </div>

                    <div className="space-y-3">
                      <div className="grid gap-3 md:grid-cols-2">
                        <div>
                          <label className="mb-2 block text-sm font-semibold text-slate-700">封禁</label>
                          <Switch
                            checked={user.isBanned}
                            onChange={(checked) => updateUser(user.id, { isBanned: checked })}
                          />
                        </div>
                        <div>
                          <label className="mb-2 block text-sm font-semibold text-slate-700">禁言</label>
                          <Switch
                            checked={user.isMuted}
                            onChange={(checked) => updateUser(user.id, { isMuted: checked })}
                          />
                        </div>
                      </div>
                      <div className="grid gap-3 md:grid-cols-2">
                        <Field label="封禁原因">
                          <input
                            value={user.bannedReason}
                            onChange={(e) => updateUser(user.id, { bannedReason: e.target.value })}
                            className="input-base bg-white"
                            placeholder="例如：恶意刷接口"
                          />
                        </Field>
                        <Field label="禁言原因">
                          <input
                            value={user.mutedReason}
                            onChange={(e) => updateUser(user.id, { mutedReason: e.target.value })}
                            className="input-base bg-white"
                            placeholder="例如：频繁刷屏"
                          />
                        </Field>
                      </div>
                    </div>

                    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
                      <div className="flex items-center gap-2 text-slate-900">
                        <Shield size={15} className="text-emerald-600" />
                        使用情况
                      </div>
                      <div className="mt-2 text-xs leading-6">
                        <div>会话数：{user.conversationCount}</div>
                        <div>发言数：{user.messageCount}</div>
                        <div>注册时间：{formatDateTime(user.createdAt)}</div>
                        <div>最近活跃：{formatDateTime(user.lastSeenAt)}</div>
                      </div>
                    </div>

                    <div className="flex items-end justify-end">
                      <ActionButton
                        busy={busyKey === `save-user:${user.id}`}
                        icon={<Save size={16} />}
                        onClick={() => saveUserProfile(user)}
                      >
                        保存权限
                      </ActionButton>
                    </div>
                  </div>
                </div>
              ))}

              {usersLoaded && users.length === 0 && (
                <EmptyState
                  icon={<Users size={34} className="text-slate-300" />}
                  title="没有匹配的用户"
                  description="可以调整搜索关键字，或者稍后再刷新一次。"
                />
              )}
            </div>
          </section>
        )}

        {activeTab === 'messages' && (
          <section className="rounded-[2rem] border border-white/70 bg-white/85 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-900">消息管理</h2>
                <p className="mt-1 text-sm text-slate-500">筛选公共/私有消息，按内容搜索，并支持在线编辑或删除。</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <GhostButton
                  busy={busyKey === 'clear-public-messages'}
                  icon={<Trash2 size={16} />}
                  onClick={clearPublicMessages}
                >
                  清空世界大厅
                </GhostButton>
                <GhostButton
                  busy={busyKey === 'load-messages'}
                  icon={<RefreshCw size={16} />}
                  onClick={() => fetchMessages()}
                >
                  刷新消息
                </GhostButton>
              </div>
            </div>

            <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_180px_180px_auto]">
              <label className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                <Search size={18} className="text-slate-400" />
                <input
                  value={messageSearch}
                  onChange={(e) => setMessageSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void fetchMessages();
                    }
                  }}
                  placeholder="搜索消息内容..."
                  className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
                />
              </label>

              <select
                value={messageScope}
                onChange={(e) => setMessageScope(e.target.value as 'all' | 'public' | 'private')}
                className="input-base"
              >
                <option value="all">全部范围</option>
                <option value="public">公共大厅</option>
                <option value="private">私有会话</option>
              </select>

              <select
                value={messageSenderType}
                onChange={(e) => setMessageSenderType(e.target.value as 'all' | 'user' | 'ai' | 'system')}
                className="input-base"
              >
                <option value="all">全部发送者</option>
                <option value="user">用户</option>
                <option value="ai">AI</option>
                <option value="system">系统</option>
              </select>

              <ActionButton
                busy={busyKey === 'load-messages'}
                icon={<Search size={16} />}
                onClick={() => fetchMessages()}
              >
                应用筛选
              </ActionButton>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
              <div>已选择 {selectedMessageIds.length} 条消息，可执行批量删除。</div>
              <GhostButton
                busy={busyKey === 'bulk-delete-messages'}
                icon={<Trash2 size={16} />}
                onClick={bulkDeleteMessages}
              >
                批量删除
              </GhostButton>
            </div>

            <div className="mt-6 space-y-4">
              {messages.map((message) => (
                <div key={message.id} className="rounded-[1.4rem] border border-slate-200 bg-slate-50/80 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex flex-1 items-start gap-3">
                      <input
                        type="checkbox"
                        checked={selectedMessageIds.includes(message.id)}
                        onChange={(e) => toggleMessageSelection(message.id, e.target.checked)}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-bold text-slate-900">{message.senderName}</span>
                          <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-500">
                            {message.senderType.toUpperCase()}
                          </span>
                        <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-500">
                          {message.conversationScope === 'public' ? '公共大厅' : '私有会话'}
                        </span>
                      </div>
                      <div className="mt-2 text-sm text-slate-500">
                        会话：{message.conversationTitle}
                        {message.ownerEmail ? ` · 会话归属：${message.ownerEmail}` : ''}
                      </div>
                        <div className="mt-1 text-xs text-slate-400">
                          发送时间：{formatDateTime(message.timestamp)}
                          {message.attachment?.name ? ` · 附件：${message.attachment.name}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex gap-3">
                      <ActionButton
                        busy={busyKey === `save-message:${message.id}`}
                        icon={<Save size={16} />}
                        onClick={() => saveAdminMessage(message)}
                      >
                        保存
                      </ActionButton>
                      <GhostButton
                        busy={busyKey === `delete-message:${message.id}`}
                        icon={<Trash2 size={16} />}
                        onClick={() => deleteAdminMessage(message)}
                      >
                        删除
                      </GhostButton>
                    </div>
                  </div>

                  <div className="mt-4">
                    <textarea
                      value={message.content}
                      onChange={(e) => updateMessage(message.id, { content: e.target.value })}
                      rows={4}
                      className="input-base resize-y bg-white"
                    />
                  </div>
                </div>
              ))}

              {messagesLoaded && messages.length === 0 && (
                <EmptyState
                  icon={<MessagesSquare size={34} className="text-slate-300" />}
                  title="没有匹配的消息"
                  description="可以修改搜索词或筛选条件后重新查询。"
                />
              )}
            </div>
          </section>
        )}

        {activeTab === 'conversations' && (
          <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
            <section className="rounded-[2rem] border border-white/70 bg-white/85 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900">会话审计</h2>
                  <p className="mt-1 text-sm text-slate-500">按会话查看归属、消息总量和最近上下文。</p>
                </div>
                <GhostButton
                  busy={busyKey === 'load-conversations'}
                  icon={<RefreshCw size={16} />}
                  onClick={() => fetchConversations()}
                >
                  刷新
                </GhostButton>
              </div>

              <div className="mt-5 space-y-3">
                <label className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <Search size={18} className="text-slate-400" />
                  <input
                    value={conversationSearch}
                    onChange={(e) => setConversationSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void fetchConversations();
                      }
                    }}
                    placeholder="搜索会话标题或描述..."
                    className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
                  />
                </label>

                <div className="flex gap-3">
                  <select
                    value={conversationScope}
                    onChange={(e) => setConversationScope(e.target.value as 'all' | 'public' | 'private')}
                    className="input-base"
                  >
                    <option value="all">全部范围</option>
                    <option value="public">公共大厅</option>
                    <option value="private">私有会话</option>
                  </select>
                  <ActionButton
                    busy={busyKey === 'load-conversations'}
                    icon={<Search size={16} />}
                    onClick={() => fetchConversations()}
                  >
                    查询
                  </ActionButton>
                </div>
              </div>

              <div className="mt-5 space-y-3">
                {conversations.map((conversation) => (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => fetchConversationDetail(conversation.id)}
                    className={`w-full rounded-[1.3rem] border px-4 py-4 text-left transition ${
                      selectedConversation?.id === conversation.id
                        ? 'border-emerald-300 bg-emerald-50/80'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-base font-bold text-slate-900">{conversation.title}</div>
                        <div className="mt-1 text-xs text-slate-500">
                          {conversation.scope === 'public' ? '公共大厅' : '私有会话'}
                          {conversation.ownerEmail ? ` · ${conversation.ownerEmail}` : ''}
                        </div>
                      </div>
                      <div className="text-right text-xs text-slate-500">
                        <div>{conversation.messageCount} 条消息</div>
                        <div>{formatDateTime(conversation.updatedAt)}</div>
                      </div>
                    </div>
                    {conversation.lastMessage && (
                      <div className="mt-3 line-clamp-2 text-sm text-slate-600">{conversation.lastMessage}</div>
                    )}
                  </button>
                ))}

                {conversationsLoaded && conversations.length === 0 && (
                  <EmptyState
                    icon={<Shield size={34} className="text-slate-300" />}
                    title="没有匹配的会话"
                    description="可以调整范围或搜索词后重新查询。"
                  />
                )}
              </div>
            </section>

            <section className="rounded-[2rem] border border-white/70 bg-white/85 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur">
              {selectedConversation ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h3 className="text-2xl font-bold text-slate-900">{selectedConversation.title}</h3>
                      <p className="mt-1 text-sm text-slate-500">
                        {selectedConversation.scope === 'public' ? '公共大厅' : '私有会话'}
                        {selectedConversation.ownerEmail ? ` · 归属 ${selectedConversation.ownerEmail}` : ''}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                      <div>消息数：{selectedConversation.messageCount}</div>
                      <div>创建时间：{formatDateTime(selectedConversation.createdAt)}</div>
                      <div>更新时间：{formatDateTime(selectedConversation.updatedAt)}</div>
                    </div>
                  </div>

                  {selectedConversation.description && (
                    <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                      {selectedConversation.description}
                    </div>
                  )}

                  <div className="mt-6 space-y-3">
                    {selectedConversationMessages.map((message) => (
                      <div key={message.id} className="rounded-[1.2rem] border border-slate-200 bg-slate-50/80 px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">{message.senderName}</span>
                          <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-500">
                            {message.senderType.toUpperCase()}
                          </span>
                          <span className="text-xs text-slate-400">{formatDateTime(message.timestamp)}</span>
                        </div>
                        <div className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">
                          {message.content || '暂无文本内容'}
                        </div>
                      </div>
                    ))}

                    {selectedConversationMessages.length === 0 && (
                      <EmptyState
                        icon={<MessagesSquare size={34} className="text-slate-300" />}
                        title="会话里还没有消息"
                        description="这个会话目前没有可审计的消息内容。"
                      />
                    )}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon={<Shield size={34} className="text-slate-300" />}
                  title="选择一个会话查看审计详情"
                  description="左侧会显示最近更新的会话，点击后可以查看完整消息上下文。"
                />
              )}
            </section>
          </div>
        )}

        {needsAuth && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/30 px-4 backdrop-blur-[2px]">
            <div className="w-full max-w-md rounded-[1.8rem] border border-white/70 bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.18)]">
              <div className="flex items-center gap-3">
                <div className="rounded-2xl bg-emerald-50 p-3 text-emerald-600">
                  <Sparkles size={20} />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">输入管理员口令</h2>
                  <p className="mt-1 text-sm text-slate-500">部署到线上后，管理接口建议始终开启口令保护。</p>
                </div>
              </div>

              <div className="mt-5">
                <Field label="管理员口令">
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAdminUnlock();
                      }
                    }}
                    className="input-base"
                    placeholder="输入 ADMIN_TOKEN"
                  />
                </Field>
              </div>

              <div className="mt-5 flex justify-end">
                <ActionButton
                  busy={busyKey === 'admin-auth'}
                  icon={<Check size={16} />}
                  onClick={handleAdminUnlock}
                >
                  验证并进入
                </ActionButton>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div
            className={`fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-2xl px-4 py-3 text-sm text-white shadow-lg ${
              toast.type === 'ok' ? 'bg-emerald-600' : 'bg-rose-600'
            }`}
          >
            {toast.type === 'ok' ? <Check size={16} /> : <AlertCircle size={16} />}
            {toast.msg}
          </div>
        )}

        {showServiceModal && serviceDraft && (
          <ModalShell
            title={editingServiceId ? '编辑服务提供商' : '添加服务提供商'}
            description="把服务配置收拢到独立弹窗，保存后再回到模型列表操作。"
            onClose={() => {
              setShowServiceModal(false);
              setEditingServiceId(null);
              setServiceDraft(null);
            }}
          >
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="服务名称">
                  <input
                    value={serviceDraft.name}
                    onChange={(e) => updateServiceDraft({ name: e.target.value })}
                    className="input-base"
                    placeholder="例如：OpenAI / DeepSeek / SiliconFlow"
                  />
                </Field>
                <Field label="服务别名">
                  <input
                    value={serviceDraft.alias}
                    onChange={(e) => updateServiceDraft({ alias: normalizeAlias(e.target.value) })}
                    className="input-base"
                    placeholder="例如：openai"
                  />
                </Field>
                <Field label="供应商">
                  <select
                    value={serviceDraft.provider}
                    onChange={(e) => {
                      const nextProvider = e.target.value;
                      updateServiceDraft({
                        provider: nextProvider,
                        baseURL: providerDefaults[nextProvider]?.baseURL || serviceDraft.baseURL,
                      });
                    }}
                    className="input-base"
                  >
                    {PROVIDERS.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="API 地址">
                  <input
                    value={serviceDraft.baseURL}
                    onChange={(e) => updateServiceDraft({ baseURL: e.target.value })}
                    className="input-base font-mono"
                    placeholder="https://api.openai.com/v1"
                  />
                </Field>
              </div>

              <Field label="API 密钥">
                <div className="space-y-2">
                  <input
                    type="password"
                    value={serviceDraft.apiKey}
                    onChange={(e) => updateServiceDraft({ apiKey: e.target.value })}
                    className="input-base font-mono"
                    placeholder={editingServiceId ? '留空则保持当前密钥不变' : 'sk-...'}
                  />
                  {editingServiceId && (
                    <div className="text-xs text-slate-500">
                      当前已配置密钥。若无需更换，请保持为空后直接保存。
                    </div>
                  )}
                </div>
              </Field>

              <div className="rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="mb-2 text-sm font-semibold text-slate-700">启用服务</div>
                <Switch
                  checked={serviceDraft.enabled}
                  onChange={(checked) => updateServiceDraft({ enabled: checked })}
                />
              </div>

              <div className="flex justify-end gap-3">
                <GhostButton
                  icon={<Trash2 size={16} />}
                  onClick={() => {
                    setShowServiceModal(false);
                    setEditingServiceId(null);
                    setServiceDraft(null);
                  }}
                >
                  取消
                </GhostButton>
                <ActionButton
                  busy={busyKey === (editingServiceId ? `save-service:${editingServiceId}` : 'create-service')}
                  icon={<Save size={16} />}
                  onClick={saveServiceDraft}
                >
                  {editingServiceId ? '保存服务' : '创建服务'}
                </ActionButton>
              </div>
            </div>
          </ModalShell>
        )}

        {showAddModelModal && selectedService && (
          <ModalShell
            title={editingModelId ? '编辑模型' : '添加模型'}
            description="支持手动填写，也可以先获取远端模型列表后直接点选回填。"
            onClose={() => {
              setShowAddModelModal(false);
              setEditingModelId(null);
              setRemoteModelOptions([]);
              setModelLibraryKeyword('');
              setModelLibraryError('');
            }}
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-3">
                <GhostButton
                  busy={busyKey === `fetch-library:${selectedService.id}`}
                  icon={<RefreshCw size={16} />}
                  onClick={fetchModelLibrary}
                >
                  获取模型列表
                </GhostButton>
                {remoteModelOptions.length > 0 && (
                  <span className="text-sm text-emerald-700">已获取 {remoteModelOptions.length} 个远端模型</span>
                )}
              </div>
              {remoteModelOptions.length > 0 && (
                <>
                  <Field label="搜索过滤">
                    <label className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <Search size={18} className="text-slate-400" />
                      <input
                        value={modelLibraryKeyword}
                        onChange={(e) => setModelLibraryKeyword(e.target.value)}
                        placeholder="搜索模型（支持多关键词）"
                        className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
                      />
                    </label>
                  </Field>
                  <Field label="可用模型">
                    <div className="max-h-[240px] space-y-2 overflow-y-auto rounded-[1.2rem] border border-slate-200 bg-slate-50 p-3">
                      {filteredRemoteModelOptions.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => selectRemoteModelForDraft(item)}
                          className={`w-full rounded-[1rem] border px-3 py-3 text-left transition ${
                            manualModelDraft.name === item.id
                              ? 'border-emerald-300 bg-emerald-50'
                              : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="break-all text-sm font-semibold text-slate-900">{item.id}</div>
                          <div className="mt-1 text-xs text-slate-500">@{item.alias}</div>
                        </button>
                      ))}
                      {filteredRemoteModelOptions.length === 0 && (
                        <div className="px-2 py-6 text-center text-sm text-slate-500">没有匹配的模型</div>
                      )}
                    </div>
                  </Field>
                </>
              )}
              {modelLibraryError && (
                <div className="rounded-[1.2rem] border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                  {modelLibraryError}
                </div>
              )}
              <Field label="模型名称">
                <input
                  value={manualModelDraft.name}
                  onChange={(e) => setManualModelDraft((prev) => ({ ...prev, name: e.target.value }))}
                  className="input-base"
                  placeholder="例如：Qwen/QwQ-32B"
                />
              </Field>
              <Field label="调用别名">
                <input
                  value={manualModelDraft.alias}
                  onChange={(e) => setManualModelDraft((prev) => ({ ...prev, alias: normalizeAlias(e.target.value) }))}
                  className="input-base"
                  placeholder="例如：qwq"
                />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="mb-2 text-sm font-semibold text-slate-700">启用</div>
                  <Switch
                    checked={manualModelDraft.enabled}
                    onChange={(checked) => setManualModelDraft((prev) => ({ ...prev, enabled: checked }))}
                  />
                </div>
                <div className="rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="mb-2 text-sm font-semibold text-slate-700">设为默认</div>
                  <Switch
                    checked={manualModelDraft.isDefault}
                    onChange={(checked) => setManualModelDraft((prev) => ({ ...prev, isDefault: checked }))}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3">
                <GhostButton icon={<Trash2 size={16} />} onClick={() => setShowAddModelModal(false)}>
                  取消
                </GhostButton>
                <ActionButton
                  busy={busyKey === (editingModelId ? `edit-model:${editingModelId}` : `add-model:${selectedService.id}`)}
                  icon={editingModelId ? <Save size={16} /> : <Plus size={16} />}
                  onClick={createManualModel}
                >
                  {editingModelId ? '保存修改' : '确认添加'}
                </ActionButton>
              </div>
            </div>
          </ModalShell>
        )}

        {showLoadModelsModal && selectedService && (
          <ModalShell
            title="选择要导入的远端模型"
            description="只会导入你勾选的模型，已存在的模型会标记并自动跳过。"
            onClose={() => setShowLoadModelsModal(false)}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-[1.2rem] border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                <span>共发现 {remoteModelOptions.length} 个远端模型</span>
                <span>已勾选 {selectedRemoteModelIds.length} 个</span>
              </div>
              <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
                {remoteModelOptions.map((model) => (
                  <label
                    key={model.id}
                    className={`flex items-start gap-3 rounded-[1.2rem] border px-4 py-3 ${
                      model.alreadyExists ? 'border-amber-200 bg-amber-50/70' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedRemoteModelIds.includes(model.id)}
                      disabled={model.alreadyExists}
                      onChange={(e) => toggleRemoteModel(model.id, e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="break-all text-sm font-semibold text-slate-900">{model.id}</div>
                      <div className="mt-1 text-xs text-slate-500">@{model.alias}</div>
                    </div>
                    {model.alreadyExists && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-700">
                        已存在
                      </span>
                    )}
                  </label>
                ))}
                {remoteModelOptions.length === 0 && (
                  <EmptyState
                    icon={<Bot size={34} className="text-slate-300" />}
                    title="没有可导入的远端模型"
                    description="请确认服务支持列出模型，或稍后重试。"
                  />
                )}
              </div>
              <div className="flex justify-end gap-3">
                <GhostButton icon={<Trash2 size={16} />} onClick={() => setShowLoadModelsModal(false)}>
                  取消
                </GhostButton>
                <ActionButton
                  busy={busyKey === `import-models:${selectedService.id}`}
                  icon={<RefreshCw size={16} />}
                  onClick={importSelectedModels}
                >
                  导入所选模型
                </ActionButton>
              </div>
            </div>
          </ModalShell>
        )}

        <style jsx global>{`
          .input-base {
            width: 100%;
            border-radius: 1rem;
            border: 1px solid #dbe4f0;
            background: white;
            padding: 0.85rem 1rem;
            font-size: 0.95rem;
            color: #0f172a;
            outline: none;
            transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
          }

          .input-base:focus {
            border-color: #34d399;
            box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.15);
          }

          .input-base::placeholder {
            color: #94a3b8;
          }
        `}</style>
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-2 block text-sm font-semibold text-slate-700">{label}</label>
      {children}
    </div>
  );
}

function Switch({
  checked,
  onChange,
  readOnly = false,
}: {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  readOnly?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => !readOnly && onChange?.(!checked)}
      className={`relative inline-flex h-9 w-16 items-center rounded-full border p-1 transition ${
        checked
          ? 'border-emerald-500 bg-emerald-500 shadow-[0_8px_18px_rgba(16,185,129,0.24)]'
          : 'border-slate-200 bg-slate-100'
      } ${readOnly ? 'cursor-default' : 'cursor-pointer'}`}
      aria-pressed={checked}
    >
      <span
        className={`h-7 w-7 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-7' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function AdminTabButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-[1rem] px-4 py-2.5 text-sm font-semibold transition ${
        active
          ? 'bg-emerald-600 text-white shadow-[0_10px_24px_rgba(16,185,129,0.22)]'
          : 'text-slate-600 hover:bg-slate-100'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function ActionButton({
  busy,
  icon,
  children,
  onClick,
}: {
  busy?: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-2 rounded-[1rem] bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(16,185,129,0.22)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {busy ? <Loader2 size={16} className="animate-spin" /> : icon}
      {children}
    </button>
  );
}

function GhostButton({
  busy,
  icon,
  children,
  onClick,
}: {
  busy?: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-2 rounded-[1rem] border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {busy ? <Loader2 size={16} className="animate-spin" /> : icon}
      {children}
    </button>
  );
}

function EmptyState({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-[1.4rem] border border-dashed border-slate-300 bg-slate-50 px-5 py-10 text-center">
      <div className="mx-auto flex justify-center">{icon}</div>
      <div className="mt-4 text-lg font-semibold text-slate-700">{title}</div>
      <div className="mt-1 text-sm text-slate-500">{description}</div>
    </div>
  );
}

function ModalShell({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 px-4 backdrop-blur-[2px]">
      <div className="w-full max-w-2xl rounded-[2rem] border border-white/70 bg-white p-6 shadow-[0_24px_80px_rgba(15,23,42,0.22)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-2xl font-bold text-slate-900">{title}</h3>
            <p className="mt-1 text-sm text-slate-500">{description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-slate-200 px-3 py-1.5 text-sm text-slate-500 transition hover:bg-slate-50"
          >
            关闭
          </button>
        </div>
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

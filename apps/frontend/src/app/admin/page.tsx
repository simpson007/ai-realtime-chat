'use client';

import { useEffect, useMemo, useState } from 'react';
import { buildBackendUrl } from '@/lib/backend';
import {
  AlertCircle,
  Bot,
  Check,
  Layers3,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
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

const ADMIN_TOKEN_STORAGE_KEY = 'chat-admin-token';

const DEFAULT_GLOBAL: GlobalConfig = {
  enabled: true,
  systemPrompt: '你是一个专业的AI助手。',
  temperature: 0.7,
  triggerPrefix: '@AI',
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

export default function AdminPage() {
  const [globalCfg, setGlobalCfg] = useState<GlobalConfig>(DEFAULT_GLOBAL);
  const [services, setServices] = useState<ServiceConfig[]>([]);
  const [providerDefaults, setProviderDefaults] = useState<Record<string, ProviderDefault>>({});
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [adminToken, setAdminToken] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [needsAuth, setNeedsAuth] = useState(false);

  const authorizedFetch = async (input: string, init: RequestInit = {}, tokenOverride?: string) => {
    const headers = new Headers(init.headers || {});
    const nextToken = tokenOverride ?? adminToken;
    if (nextToken) {
      headers.set('X-Admin-Token', nextToken);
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

  useEffect(() => {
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
  }, []);

  const filteredServices = useMemo(() => {
    const keyword = search.trim().toLowerCase();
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
  }, [search, services]);

  const selectedService = services.find((service) => service.id === selectedServiceId) || null;
  const allModels = services.flatMap((service) => service.models);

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

  const updateSelectedService = (patch: Partial<ServiceConfig>) => {
    if (!selectedService) return;
    setServices((prev) =>
      prev.map((service) => (service.id === selectedService.id ? { ...service, ...patch } : service)),
    );
  };

  const updateModel = (modelId: string, patch: Partial<ModelConfig>) => {
    if (!selectedService) return;
    setServices((prev) =>
      prev.map((service) =>
        service.id !== selectedService.id
          ? service
          : {
              ...service,
              models: service.models.map((model) =>
                model.id === modelId ? { ...model, ...patch } : model,
              ),
            },
      ),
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

  const addService = async () => {
    setBusyKey('add-service');
    try {
      const draft = createDraftService(providerDefaults);
      const res = await authorizedFetch('/api/admin/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '新增服务失败');
      replaceFromPayload(data.data);
      setSelectedServiceId(data.serviceId);
      showToast('ok', '已新增模型服务');
    } catch (error: any) {
      showToast('err', error?.message || '新增失败');
    } finally {
      setBusyKey(null);
    }
  };

  const saveService = async () => {
    if (!selectedService) return;
    setBusyKey(`save-service:${selectedService.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/services/${selectedService.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selectedService),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存服务失败');
      replaceFromPayload(data.data);
      showToast('ok', '服务配置已保存');
    } catch (error: any) {
      showToast('err', error?.message || '保存失败');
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
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '加载模型失败');
      replaceFromPayload(data.data);
      showToast('ok', `已加载 ${data.loaded} 个远端模型`);
    } catch (error: any) {
      showToast('err', error?.message || '加载模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  const addModel = async () => {
    if (!selectedService) return;
    setBusyKey(`add-model:${selectedService.id}`);
    try {
      const payload = {
        serviceId: selectedService.id,
        name: selectedService.models.length === 0 ? providerDefaults[selectedService.provider]?.model || 'gpt-4o-mini' : 'new-model',
        alias: normalizeAlias(selectedService.alias || selectedService.name || 'ai'),
        enabled: true,
        isDefault: selectedService.models.length === 0,
      };
      const res = await authorizedFetch('/api/admin/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '添加模型失败');
      replaceFromPayload(data.data);
      showToast('ok', '已新增模型');
    } catch (error: any) {
      showToast('err', error?.message || '添加模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  const saveModel = async (model: ModelConfig) => {
    setBusyKey(`save-model:${model.id}`);
    try {
      const res = await authorizedFetch(`/api/admin/models/${model.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(model),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存模型失败');
      replaceFromPayload(data.data);
      showToast('ok', `模型 ${model.alias} 已保存`);
    } catch (error: any) {
      showToast('err', error?.message || '保存模型失败');
    } finally {
      setBusyKey(null);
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

  const providerName = (providerId: string) =>
    PROVIDERS.find((item) => item.id === providerId)?.name || providerId;

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-[#f8fafc] text-slate-500">加载中...</div>;
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(99,102,241,0.12),_transparent_32%),linear-gradient(180deg,#f8fafc_0%,#eef6ff_100%)] px-4 py-8 md:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-8 flex items-center gap-4">
          <div className="rounded-[1.6rem] bg-gradient-to-br from-indigo-600 to-violet-600 p-4 text-white shadow-lg">
            <Sparkles size={28} />
          </div>
          <div>
            <h1 className="text-4xl font-black tracking-tight text-slate-900">AI 助手管理</h1>
            <p className="mt-1 text-base text-slate-500">多服务、多模型配置，支持检测、加载和 `@别名` 调用</p>
          </div>
        </div>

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
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索模型平台或模型别名..."
                className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
              />
            </label>

            <div className="space-y-3">
              {filteredServices.map((service) => (
                <button
                  key={service.id}
                  type="button"
                  onClick={() => setSelectedServiceId(service.id)}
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
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={addService}
              disabled={busyKey === 'add-service'}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-[1.2rem] border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              {busyKey === 'add-service' ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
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
                    placeholder="@AI"
                  />
                </Field>
                <Field label="默认模型别名">
                  <select
                    value={globalCfg.defaultModelAlias}
                    onChange={(e) => setGlobalCfg((prev) => ({ ...prev, defaultModelAlias: e.target.value }))}
                    className="input-base"
                  >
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
                      `@AI` 将走默认模型，`@模型别名` 将直连对应模型。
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
                    onChange={(checked) => updateSelectedService({ enabled: checked })}
                  />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="服务名称">
                    <input
                      value={selectedService.name}
                      onChange={(e) => updateSelectedService({ name: e.target.value })}
                      className="input-base"
                    />
                  </Field>
                  <Field label="服务别名">
                    <input
                      value={selectedService.alias}
                      onChange={(e) => updateSelectedService({ alias: normalizeAlias(e.target.value) })}
                      className="input-base"
                      placeholder="kimi"
                    />
                  </Field>
                  <Field label="供应商">
                    <select
                      value={selectedService.provider}
                      onChange={(e) => {
                        const nextProvider = e.target.value;
                        updateSelectedService({
                          provider: nextProvider,
                          baseURL: providerDefaults[nextProvider]?.baseURL || selectedService.baseURL,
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
                      value={selectedService.baseURL}
                      onChange={(e) => updateSelectedService({ baseURL: e.target.value })}
                      className="input-base font-mono"
                      placeholder="https://api.openai.com/v1"
                    />
                  </Field>
                </div>

                <div className="mt-4">
                  <Field label="API 密钥">
                    <div className="flex gap-3">
                      <input
                        type="password"
                        value={selectedService.apiKey}
                        onChange={(e) => updateSelectedService({ apiKey: e.target.value })}
                        className="input-base flex-1 font-mono"
                        placeholder="sk-..."
                      />
                      <GhostButton
                        busy={busyKey === `check:${selectedService.id}`}
                        icon={<Check size={16} />}
                        onClick={checkService}
                      >
                        检测
                      </GhostButton>
                    </div>
                  </Field>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                  <div className="text-sm text-slate-500">建议先检测服务，再加载模型列表。</div>
                  <div className="flex flex-wrap gap-3">
                    <GhostButton
                      busy={busyKey === `load-models:${selectedService.id}`}
                      icon={<RefreshCw size={16} />}
                      onClick={loadModels}
                    >
                      加载模型
                    </GhostButton>
                    <ActionButton
                      busy={busyKey === `save-service:${selectedService.id}`}
                      icon={<Save size={16} />}
                      onClick={saveService}
                    >
                      保存服务
                    </ActionButton>
                  </div>
                </div>

                <div className="mt-8">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xl font-bold text-slate-900">模型列表</h3>
                      <p className="mt-1 text-sm text-slate-500">启用后可通过 `@模型别名` 使用，对默认模型也支持 `@AI`。</p>
                    </div>
                    <GhostButton
                      busy={busyKey === `add-model:${selectedService.id}`}
                      icon={<Plus size={16} />}
                      onClick={addModel}
                    >
                      添加模型
                    </GhostButton>
                  </div>

                  <div className="space-y-4">
                    {selectedService.models.map((model) => (
                      <div key={model.id} className="rounded-[1.4rem] border border-slate-200 bg-slate-50/70 p-4">
                        <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_220px_auto]">
                          <Field label="模型名称">
                            <input
                              value={model.name}
                              onChange={(e) => updateModel(model.id, { name: e.target.value })}
                              className="input-base bg-white"
                              placeholder="gpt-4o-mini"
                            />
                          </Field>
                          <Field label="调用别名">
                            <input
                              value={model.alias}
                              onChange={(e) => updateModel(model.id, { alias: normalizeAlias(e.target.value) })}
                              className="input-base bg-white"
                              placeholder="kimi"
                            />
                          </Field>
                          <div className="flex items-end gap-3">
                            <div className="min-w-[76px]">
                              <label className="mb-2 block text-sm font-semibold text-slate-700">启用</label>
                              <Switch
                                checked={model.enabled}
                                onChange={(checked) => updateModel(model.id, { enabled: checked })}
                              />
                            </div>
                            <div className="min-w-[92px]">
                              <label className="mb-2 block text-sm font-semibold text-slate-700">默认</label>
                              <Switch
                                checked={model.isDefault}
                                onChange={(checked) =>
                                  setServices((prev) =>
                                    prev.map((service) => ({
                                      ...service,
                                      models: service.models.map((item) => ({
                                        ...item,
                                        isDefault: item.id === model.id ? checked : false,
                                      })),
                                    })),
                                  )
                                }
                              />
                            </div>
                            <ActionButton
                              busy={busyKey === `save-model:${model.id}`}
                              icon={<Save size={16} />}
                              onClick={() => saveModel(model)}
                            >
                              保存
                            </ActionButton>
                            <GhostButton
                              busy={busyKey === `delete-model:${model.id}`}
                              icon={<Trash2 size={16} />}
                              onClick={() => deleteModel(model)}
                            >
                              删除
                            </GhostButton>
                          </div>
                        </div>
                        <div className="mt-3 text-xs text-slate-500">
                          使用方式：`@{model.alias}`；如果设置为默认模型，也可通过 `{globalCfg.triggerPrefix}` 使用。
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

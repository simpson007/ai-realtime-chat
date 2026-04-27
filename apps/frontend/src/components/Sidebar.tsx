'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, User, X, Camera, PencilLine, Plus, Globe2, EyeOff, Trash2, ChevronDown, LogIn, LogOut, MessageSquare } from 'lucide-react';
import { useChatStore } from '@/store/useChatStore';
import { clearPrivateConversations, createPrivateConversation, deletePrivateConversation, fetchConversationDetail } from '@/lib/backend';
import { signOutFromSupabase, uploadUserAsset } from '@/lib/auth';
import { Conversation } from '@shared/types/chat';

const MAX_AVATAR_SIZE = 1024 * 1024;

function formatSidebarTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function Avatar({
  src,
  name,
  size = 'w-10 h-10',
}: {
  src?: string;
  name: string;
  size?: string;
}) {
  if (src) {
    return <img src={src} alt={name} className={`${size} rounded-xl object-cover border border-slate-200`} />;
  }

  return (
    <div className={`${size} bg-primary-100 rounded-xl flex items-center justify-center text-primary`}>
      <User size={20} />
    </div>
  );
}

const MountainLogo = () => (
  <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-5 h-5">
    {/* 三座山峰 - 几何化三角形 */}
    <path d="M12 4L19 18H5L12 4Z" fill="white" fillOpacity="0.9" /> {/* 主峰 */}
    <path d="M7 10L13 20H1L7 10Z" fill="white" fillOpacity="0.5" /> {/* 左峰 */}
    <path d="M17 10L23 20H11L17 10Z" fill="white" fillOpacity="0.5" /> {/* 右峰 */}
    
    {/* 斜月负空间 - 通过切减路径实现 */}
    <path 
      d="M10 16.5C10 16.5 11.5 15.5 13.5 15.5C15.5 15.5 17 16.5 17 16.5C16 17.5 14.5 18 13.5 18C12.5 18 11 17.5 10 16.5Z" 
      fill="#2A5243" 
    />

    {/* 三星 - 发光的星点 */}
    <circle cx="12" cy="3.5" r="0.8" fill="white" className="animate-pulse" />
    <circle cx="8" cy="11" r="0.6" fill="white" />
    <circle cx="16" cy="11" r="0.6" fill="white" />
  </svg>
);

export const Sidebar = () => {
  const [loadingConversationId, setLoadingConversationId] = useState<string | null>(null);
  const [isProfileEditorOpen, setIsProfileEditorOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftAvatar, setDraftAvatar] = useState('');
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const {
    publicConversation,
    privateConversations,
    messagesByConversation,
    activeConversationId,
    activeScope,
    myName,
    myAvatar,
    isInvisible,
    isConnected,
    isLoggedIn,
    isSidebarOpen,
    setSidebarOpen,
    addPrivateConversation,
    clearPrivateConversationState,
    removePrivateConversation,
    selectConversation,
    setConversationMessages,
    openLoginPrompt,
  } = useChatStore();

  const openProfileEditor = () => {
    if (!isLoggedIn) {
      openLoginPrompt('profile');
      setIsProfileMenuOpen(false);
      return;
    }

    setIsProfileEditorOpen(true);
  };

  useEffect(() => {
    if (!isProfileEditorOpen) return;
    setDraftName(myName || '');
    setDraftAvatar(myAvatar || '');
  }, [isProfileEditorOpen, myAvatar, myName]);

  useEffect(() => {
    if (!isProfileMenuOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    };

    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [isProfileMenuOpen]);

  const handleSelectConversation = async (conversation: Conversation) => {
    if (messagesByConversation[conversation.id]) {
      selectConversation(conversation.id, conversation.scope);
      setSidebarOpen(false);
      return;
    }

    try {
      setLoadingConversationId(conversation.id);
      const detail = await fetchConversationDetail(conversation.id);
      setConversationMessages(conversation.id, detail.messages);
      selectConversation(conversation.id, conversation.scope);
      setSidebarOpen(false);
    } catch (error) {
      console.error('Failed to load conversation:', error);
      window.alert('会话加载失败，请稍后重试。');
    } finally {
      setLoadingConversationId(null);
    }
  };

  const handleCreateConversation = async () => {
    if (!isLoggedIn) {
      openLoginPrompt('quota');
      return;
    }

    try {
      const created = await createPrivateConversation();
      addPrivateConversation(created.conversation);
      setConversationMessages(created.conversation.id, created.messages);
      selectConversation(created.conversation.id, 'private');
      setSidebarOpen(false);
    } catch (error) {
      console.error('Failed to create private conversation:', error);
      window.alert('新建会话失败，请稍后重试。');
    }
  };

  const handleClearPrivateChats = async () => {
    if (!isLoggedIn) {
      openLoginPrompt('quota');
      return;
    }

    const shouldClear = window.confirm('确定清空所有私人 AI 会话吗？');
    if (!shouldClear) return;

    try {
      await clearPrivateConversations();
      clearPrivateConversationState();
      setIsProfileMenuOpen(false);
    } catch (error) {
      console.error('Failed to clear private conversations:', error);
      window.alert('清空失败，请稍后重试。');
    }
  };

  const handleDeleteConversation = async (conversationId: string) => {
    if (!isLoggedIn) {
      openLoginPrompt('quota');
      return;
    }

    const shouldDelete = window.confirm('确定删除这条私聊会话吗？');
    if (!shouldDelete) return;

    try {
      await deletePrivateConversation(conversationId);
      removePrivateConversation(conversationId);
    } catch (error) {
      console.error('Failed to delete private conversation:', error);
      window.alert('删除失败，请稍后重试。');
    }
  };

  const handleAvatarFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      window.alert('头像仅支持图片文件。');
      event.target.value = '';
      return;
    }

    if (file.size > MAX_AVATAR_SIZE) {
      window.alert('头像大小不能超过 1MB。');
      event.target.value = '';
      return;
    }

    try {
      const uploaded = await uploadUserAsset(file, 'avatars');
      setDraftAvatar(uploaded.url);
    } catch (error) {
      console.error('Failed to upload avatar:', error);
      window.alert('头像上传失败，请稍后重试。');
      event.target.value = '';
    }
  };

  const handleSaveProfile = () => {
    if (!draftName.trim()) {
      window.alert('用户名不能为空。');
      return;
    }

    window.dispatchEvent(new CustomEvent('chat-update-my-profile', {
      detail: {
        name: draftName,
        avatar: draftAvatar,
      },
    }));
    setIsProfileEditorOpen(false);
  };

  const toggleInvisibleMode = () => {
    if (!isLoggedIn) {
      openLoginPrompt('profile');
      setIsProfileMenuOpen(false);
      return;
    }

    window.dispatchEvent(new CustomEvent('chat-update-visibility', {
      detail: {
        isInvisible: !isInvisible,
      },
    }));
    setIsProfileMenuOpen(false);
  };

  const handleSignOut = async () => {
    await signOutFromSupabase();
    setIsProfileMenuOpen(false);
  };

  return (
    <>
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-900/20 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {isProfileEditorOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/20 backdrop-blur-sm px-4">
          <div className="w-full max-w-sm rounded-3xl bg-white shadow-2xl p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-lg font-semibold text-slate-800">编辑个人资料</h3>
              <button
                onClick={() => setIsProfileEditorOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex flex-col items-center text-center mb-5">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatarFile}
              />
              <button onClick={() => avatarInputRef.current?.click()} className="relative" title="上传头像">
                <Avatar src={draftAvatar} name={draftName || myName || '头像'} size="w-20 h-20" />
                <span className="absolute right-0 bottom-0 w-7 h-7 rounded-full bg-primary text-white flex items-center justify-center shadow-lg">
                  <Camera size={14} />
                </span>
              </button>
              <p className="mt-3 text-xs text-slate-400">支持 JPG/PNG/WebP，最大 1MB</p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-sm text-slate-500">用户名</label>
                <input
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                  maxLength={20}
                  className="mt-1 w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-primary/40"
                  placeholder="请输入用户名"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setIsProfileEditorOpen(false)}
                  className="flex-1 rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-600 hover:bg-slate-50 transition-colors"
                >
                  取消
                </button>
                <button
                  onClick={handleSaveProfile}
                  className="flex-1 rounded-2xl bg-primary px-4 py-3 text-sm text-white hover:bg-primary-dark transition-colors"
                >
                  保存
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <aside
        className={`
          fixed inset-y-0 left-0 z-50 w-72 bg-brand-bg flex flex-col flex-shrink-0 transition-transform duration-300 ease-in-out
          lg:translate-x-0 lg:static lg:z-auto
          ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
      >
        <div className="p-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-brand-primary rounded-lg flex items-center justify-center">
              <MountainLogo />
            </div>
            <h1 className="text-lg font-bold text-brand-text-title">方寸山</h1>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="p-2 hover:bg-brand-light/50 rounded-lg transition-colors text-brand-text-sub lg:hidden"
          >
            <X size={20} />
          </button>
        </div>

        <div className="px-4 pb-2">
          <button
            onClick={handleCreateConversation}
            className="w-full rounded-xl bg-brand-primary px-4 py-3 text-sm font-medium text-white hover:bg-brand-secondary transition-colors flex items-center justify-center gap-2"
          >
            <Plus size={16} />
            新建对话
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-2 space-y-3">
          <div>
            <h2 className="px-2 text-xs font-semibold text-brand-text-sub uppercase tracking-wider mb-2">公共区域</h2>
            <button
              onClick={() => handleSelectConversation(publicConversation || {
                id: 'public-lobby',
                title: '世界大厅',
                scope: 'public',
                timestamp: Date.now(),
              })}
              className={`w-full rounded-2xl p-4 text-left transition-all ${
                activeScope === 'public'
                  ? 'bg-brand-light text-brand-text-title'
                  : 'hover:bg-white/50 text-brand-text-body'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-semibold">
                    <Globe2 size={16} className={activeScope === 'public' ? 'text-brand-primary' : 'text-brand-text-sub'} />
                    <span className="truncate">{publicConversation?.title || '世界大厅'}</span>
                  </div>
                  <div className="mt-2 text-xs opacity-70">{publicConversation?.description || '方寸之间，惊蛰乍起'}</div>
                </div>
                <span className="shrink-0 text-[10px] opacity-60">🟢 {publicConversation?.onlineCount ?? 0}</span>
              </div>
            </button>
          </div>

          <div className="pt-1 border-t border-brand-light/30">
            <h2 className="px-2 pt-2 text-xs font-semibold text-brand-text-sub uppercase tracking-wider mb-2">我的 AI 会话</h2>
            <div className="space-y-1">
              {privateConversations.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 px-4 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-brand-light/30 flex items-center justify-center mb-3">
                    <MessageSquare className="text-brand-text-sub/20" size={24} />
                  </div>
                  <p className="text-xs text-brand-text-sub/60">暂无私人会话</p>
                </div>
              ) : (
                privateConversations.map((conversation) => (
                  <div
                    key={conversation.id}
                    className={`w-full flex items-start gap-2 p-3 rounded-2xl transition-all ${
                      activeScope === 'private' && activeConversationId === conversation.id
                        ? 'bg-brand-light text-brand-text-title'
                        : 'hover:bg-white/50 text-brand-text-body'
                    } ${loadingConversationId === conversation.id ? 'opacity-60' : ''}`}
                  >
                    <button
                      onClick={() => handleSelectConversation(conversation)}
                      disabled={loadingConversationId === conversation.id}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center justify-between w-full mb-1 gap-3">
                        <span className="font-medium truncate">{conversation.title}</span>
                        <span className="text-[10px] opacity-60 shrink-0">
                          {loadingConversationId === conversation.id ? '加载中' : formatSidebarTime(conversation.timestamp)}
                        </span>
                      </div>
                      {conversation.lastMessage && (
                        <p className="text-xs opacity-60 truncate w-full text-left">{conversation.lastMessage}</p>
                      )}
                    </button>
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        handleDeleteConversation(conversation.id);
                      }}
                      className="mt-0.5 p-1.5 rounded-lg text-brand-text-sub/40 hover:text-rose-500 hover:bg-white transition-colors"
                      title="删除私聊"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-brand-light/30">
          {!isLoggedIn && (
            <Link
              href="/login"
              className="mb-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-brand-primary/10 bg-brand-light/50 px-4 py-3 text-sm font-medium text-brand-primary transition-colors hover:bg-brand-light"
            >
              <LogIn size={16} />
              去登录，开启更多灵感时刻
            </Link>
          )}
          <div className="relative" ref={menuRef}>
            <div className="p-3 bg-white/50 rounded-2xl flex items-center justify-between group hover:bg-white transition-all">
              <button onClick={openProfileEditor} className="flex items-center gap-3 text-left min-w-0">
                <div className="relative shrink-0">
                  <Avatar src={myAvatar} name={myName || '用户头像'} />
                  {isConnected && !isInvisible && (
                    <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-emerald-500 border-2 border-brand-bg rounded-full"></div>
                  )}
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-sm font-semibold text-brand-text-title truncate max-w-[110px]">{myName || '游客'}</span>
                  <span className={`text-[10px] font-medium ${!isLoggedIn ? 'text-amber-600' : isInvisible ? 'text-brand-text-sub' : 'text-emerald-600'}`}>
                    {!isLoggedIn ? '游客模式' : isInvisible ? '大厅隐身中' : '在线'}
                  </span>
                </div>
              </button>
              <button
                onClick={() => setIsProfileMenuOpen((current) => !current)}
                className="p-2 text-brand-text-sub hover:text-brand-text-title transition-colors rounded-xl hover:bg-white"
                title="更多设置"
              >
                <ChevronDown size={16} />
              </button>
            </div>

            {isProfileMenuOpen && (
              <div className="absolute bottom-[calc(100%+12px)] left-0 right-0 rounded-2xl border border-slate-100 bg-white shadow-2xl shadow-slate-200/80 p-2 z-20">
                <button
                  onClick={() => {
                    setIsProfileMenuOpen(false);
                    openProfileEditor();
                  }}
                  className="w-full rounded-xl px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <PencilLine size={15} />
                  编辑资料
                </button>
                <button
                  onClick={toggleInvisibleMode}
                  className="w-full rounded-xl px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <EyeOff size={15} />
                  {isInvisible ? '退出隐身模式' : '大厅隐身模式'}
                </button>
                <button
                  onClick={handleClearPrivateChats}
                  className="w-full rounded-xl px-3 py-2.5 text-left text-sm text-rose-500 hover:bg-rose-50 flex items-center gap-2"
                >
                  <Trash2 size={15} />
                  清空私聊记录
                </button>
                <button
                  onClick={handleSignOut}
                  className="w-full rounded-xl px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <LogOut size={15} />
                  退出登录
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
};

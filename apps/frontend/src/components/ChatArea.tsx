'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Menu, Paperclip, Send, Smile, Users, User, Bot } from 'lucide-react';
import { useChatStore } from '@/store/useChatStore';
import { useSocket } from '@/hooks/useSocket';
import { MessageItem, TypingIndicator } from './MessageItems';
import { Attachment, Conversation, Message } from '@shared/types/chat';
import { fetchConversationDetail } from '@/lib/backend';
import { checkSensitiveWords } from '@/utils/sensitiveWords';
import { consumeGuestAiUsage, getGuestAiUsage } from '@/lib/guestAccess';

const MAX_UPLOAD_SIZE = 1024 * 1024;
const ALL_EMOJIS = [
  '🙂', '🥹', '😍', '🙄', '😎', '😭', '🥳', '🤭', '😴', '😡',
  '😠', '😘', '😁', '🤣', '😢', '🥺', '😏', '🤔', '🤯', '🤗',
  '😊', '🙃', '😒', '😤', '😬', '😅', '😂', '🤩', '😇', '🫠',
  '😱', '😌', '😋', '🤤', '😷', '🤒', '🤓', '🧐', '😜', '😝',
  '🤨', '😳', '🥰', '😞', '😟', '😥', '😓', '🫣', '🫡', '😶',
  '👍', '👎', '👏', '🙏', '🤝', '👌', '✌️', '🤞', '💪', '👀',
  '❤️', '💛', '🔥', '✨', '🎉', '🎈', '🌈', '☕', '🌞', '🍀',
];
const PUBLIC_AI_PREFIX = '@星灵 ';

function normalizePublicAiPrompt(content: string) {
  return String(content || '')
    .replace(/^@星灵\s*/, '')
    .trimStart();
}

function formatAttachmentSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function OnlineUserAvatar({ name, avatar }: { name: string; avatar?: string }) {
  if (avatar) {
    return <img src={avatar} alt={name} className="w-9 h-9 rounded-full object-cover border border-slate-200" />;
  }

  return (
    <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center">
      <User size={16} />
    </div>
  );
}

export const ChatArea = () => {
  const {
    publicConversation,
    privateConversations,
    messagesByConversation,
    activeConversationId,
    activeScope,
    isAiTyping,
    myId,
    myName,
    onlineCount,
    onlineUsers,
    isLoggedIn,
    guestAiUsage,
    toggleSidebar,
    selectConversation,
    setConversationMessages,
    setGuestAiUsage,
    openLoginPrompt,
  } = useChatStore();
  const { sendMessage, regenerateMessage } = useSocket();
  const [inputValue, setInputValue] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<Attachment | null>(null);
  const [isOnlineUsersOpen, setIsOnlineUsersOpen] = useState(false);
  const [isEmojiOpen, setIsEmojiOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const emojiPanelRef = useRef<HTMLDivElement>(null);

  const currentConversation: Conversation | null = activeScope === 'public'
    ? publicConversation
    : privateConversations.find((conversation) => conversation.id === activeConversationId) || null;
  const displayedMessages = messagesByConversation[activeConversationId] || [];
  const isPublicAiMode = activeScope === 'public' && inputValue.startsWith(PUBLIC_AI_PREFIX);
  const guestAiHint = activeScope === 'private' || isPublicAiMode;

  useEffect(() => {
    if (!currentConversation) return;
    if (messagesByConversation[currentConversation.id]) return;

    let cancelled = false;
    fetchConversationDetail(currentConversation.id)
      .then((detail) => {
        if (cancelled) return;
        setConversationMessages(detail.conversation.id, detail.messages);
      })
      .catch((error) => {
        console.error('Failed to load active conversation detail:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [currentConversation, messagesByConversation, setConversationMessages]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [displayedMessages, isAiTyping]);

  useEffect(() => {
    const handleBlocked = (event: Event) => {
      const customEvent = event as CustomEvent<{ reason: string }>;
      window.alert(customEvent.detail?.reason || '消息发送失败');
    };

    window.addEventListener('chat-send-blocked', handleBlocked);
    return () => window.removeEventListener('chat-send-blocked', handleBlocked);
  }, []);

  useEffect(() => {
    if (!isEmojiOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (!emojiPanelRef.current?.contains(event.target as Node)) {
        setIsEmojiOpen(false);
      }
    };

    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [isEmojiOpen]);

  useEffect(() => {
    setInputValue('');
    setPendingAttachment(null);
    setIsEmojiOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [activeConversationId, activeScope]);

  const handleSend = () => {
    if (!currentConversation) return;
    if (!inputValue.trim() && !pendingAttachment) return;

    const trimmedContent = inputValue.trim();
    const isAiRequest = activeScope === 'private' || (activeScope === 'public' && trimmedContent.startsWith(PUBLIC_AI_PREFIX));
    if (checkSensitiveWords(trimmedContent)) {
      window.alert('内容包含敏感词，请调整后再发送。');
      return;
    }

    if (isAiRequest && !isLoggedIn) {
      const latestUsage = getGuestAiUsage();
      setGuestAiUsage(latestUsage);
      if (latestUsage.remaining <= 0) {
        openLoginPrompt('quota');
        return;
      }
      setGuestAiUsage(consumeGuestAiUsage());
    }

    sendMessage(currentConversation.id, inputValue.trim(), pendingAttachment || undefined);
    setInputValue('');
    setPendingAttachment(null);
    setIsEmojiOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePickAttachment = () => {
    fileInputRef.current?.click();
  };

  const handleAttachmentChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_UPLOAD_SIZE) {
      window.alert('附件不能超过 1MB。');
      event.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setPendingAttachment({
        kind: file.type.startsWith('image/') ? 'image' : 'file',
        name: file.name,
        dataUrl: String(reader.result || ''),
        size: file.size,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleClearAttachment = () => {
    setPendingAttachment(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleInsertEmoji = (emoji: string) => {
    setInputValue((current) => `${current}${emoji}`);
    setIsEmojiOpen(false);
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const handleTogglePublicAi = () => {
    if (activeScope !== 'public') return;

    setInputValue((current) => {
      if (current.startsWith(PUBLIC_AI_PREFIX)) {
        return normalizePublicAiPrompt(current);
      }

      const trimmed = current.trimStart();
      return `${PUBLIC_AI_PREFIX}${trimmed}`;
    });

    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const handleRegenerate = (messageId: string) => {
    const targetIndex = displayedMessages.findIndex((message) => message.id === messageId);
    if (targetIndex <= 0 || !currentConversation) return;

    if (!isLoggedIn) {
      const latestUsage = getGuestAiUsage();
      setGuestAiUsage(latestUsage);
      if (latestUsage.remaining <= 0) {
        openLoginPrompt('quota');
        return;
      }
      setGuestAiUsage(consumeGuestAiUsage());
    }

    regenerateMessage(currentConversation.id, messageId);
  };

  const formatTime = (timestamp: number) =>
    new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

  const isMine = (message: Message) =>
    message.senderType === 'user' &&
    ((!!myId && !!message.senderId && message.senderId === myId) ||
      (!!myName && !message.senderId && message.senderName === myName));

  const decoratedMessages = useMemo(() => {
    const mergeWindowMs = 2 * 60 * 1000;

    return displayedMessages.map((message, index) => {
      const previous = displayedMessages[index - 1];
      const merged =
        !!previous &&
        previous.senderType === message.senderType &&
        previous.senderName === message.senderName &&
        message.senderType !== 'system' &&
        message.timestamp - previous.timestamp < mergeWindowMs;

      return { message, merged };
    });
  }, [displayedMessages]);

  return (
    <div className="flex-1 flex flex-col bg-chat-bg overflow-hidden relative">
      {isOnlineUsersOpen && activeScope === 'public' && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-slate-900/20 backdrop-blur-sm px-4">
          <div className="w-full max-w-sm rounded-3xl bg-white shadow-2xl p-6">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="text-lg font-semibold text-slate-800">在线用户</h3>
                <p className="text-sm text-slate-400">{onlineCount} 人在线</p>
              </div>
              <button
                onClick={() => setIsOnlineUsersOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
              >
                <span className="sr-only">关闭</span>
                ×
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto custom-scrollbar space-y-3">
              {onlineUsers.length === 0 ? (
                <div className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-400">暂无在线用户</div>
              ) : (
                onlineUsers.map((user) => (
                  <div key={user.senderId} className="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3">
                    <OnlineUserAvatar name={user.senderName} avatar={user.senderAvatar} />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-700 truncate">{user.senderName}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <header className="h-16 px-4 lg:px-8 flex items-center justify-between bg-white/50 backdrop-blur-md border-b border-slate-100 flex-shrink-0 z-30">
        <div className="flex items-center gap-3">
          <button
            onClick={toggleSidebar}
            className="p-2 -ml-2 text-slate-500 hover:bg-slate-100 rounded-lg lg:hidden"
          >
            <Menu size={24} />
          </button>
          <div className="flex flex-col">
            <h2 className="text-sm lg:text-base font-bold text-slate-800">
              {currentConversation?.title || (activeScope === 'public' ? '世界大厅' : '新建对话')}
            </h2>
            {activeScope === 'public' ? (
              <button onClick={() => setIsOnlineUsersOpen(true)} className="flex items-center gap-1.5 text-left">
                <span className="w-1.5 h-1.5 bg-green-500 rounded-full shadow-[0_0_6px_rgba(34,197,94,0.4)]"></span>
                <span className="text-[10px] text-slate-400 font-medium hover:text-slate-600 transition-colors">
                  {onlineCount} 人在线
                </span>
                <Users size={12} className="text-slate-300" />
              </button>
            ) : (
              <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-medium">
                <Bot size={12} className="text-primary" />
                只有你和 AI 可见
              </div>
            )}
          </div>
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 lg:px-8 py-6 space-y-1 custom-scrollbar">
        {activeScope === 'public' && (
          <div className="mb-4 inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-500">
            欢迎加入全局讨论。这是一个公开的交流空间，期待你的精彩发言
          </div>
        )}

        {decoratedMessages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm text-slate-400">
            {activeScope === 'public' ? '世界大厅里还没有消息，发一条试试看。' : '开始一段新的 AI 私聊吧'}
          </div>
        ) : (
          decoratedMessages.map(({ message, merged }) => (
            <MessageItem
              key={message.id}
              message={message}
              isMine={isMine(message)}
              merged={merged}
              formatTime={formatTime}
              canRegenerate={activeScope === 'private'}
              onRegenerate={handleRegenerate}
            />
          ))
        )}
        {isAiTyping && <TypingIndicator />}
      </div>

      <div className="p-4 lg:p-8 pt-0">
        <div
          ref={emojiPanelRef}
          className="bg-white border border-slate-100 rounded-2xl lg:rounded-3xl shadow-xl shadow-slate-200/50 flex flex-col overflow-visible focus-within:border-primary/30 transition-all"
        >
          <input ref={fileInputRef} type="file" className="hidden" onChange={handleAttachmentChange} />

          {pendingAttachment && (
            <div className="px-4 lg:px-6 pt-4 lg:pt-5">
              <div className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2">
                {pendingAttachment.kind === 'image' ? (
                  <img
                    src={pendingAttachment.dataUrl}
                    alt={pendingAttachment.name}
                    className="w-12 h-12 rounded-xl object-cover border border-slate-200"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-xs text-slate-500">
                    文件
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-700 truncate">{pendingAttachment.name}</div>
                  <div className="text-xs text-slate-400">{formatAttachmentSize(pendingAttachment.size)}</div>
                </div>

                <button
                  onClick={handleClearAttachment}
                  className="p-2 text-slate-400 hover:text-slate-600 hover:bg-white rounded-xl transition-colors"
                  title="移除附件"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={inputValue}
            onChange={(event) => setInputValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                handleSend();
              }
            }}
            placeholder={activeScope === 'public'
              ? '输入消息，或 @星灵 提问...'
              : '向 AI 发送消息...'}
            className="w-full px-4 lg:px-6 py-3 lg:py-4 resize-none bg-transparent outline-none text-[14px] lg:text-[15px] placeholder:text-slate-400 min-h-[60px] lg:min-h-[100px]"
            rows={2}
          />

          {!isLoggedIn && guestAiHint && (
            <div className="px-4 lg:px-6 pb-1 text-xs text-slate-400">
              {guestAiUsage.remaining > 0
                ? `游客试用中，今日还可与 AI 对话 ${guestAiUsage.remaining} 次。`
                : '今日 AI 试用次数已用完，继续逛大厅或登录后再聊。'}
            </div>
          )}

            <div className="relative px-4 lg:px-6 py-2 lg:py-3 flex items-center justify-between border-t border-slate-50 bg-slate-50/30">
              <div className="flex items-center gap-1">
                <button
                  onClick={handlePickAttachment}
                className="p-2 text-slate-400 hover:text-primary transition-colors hover:bg-white rounded-lg"
                title="上传附件"
                >
                  <Paperclip size={18} />
                </button>
                {activeScope === 'public' && (
                  <button
                    onClick={handleTogglePublicAi}
                    className={`p-2 transition-colors rounded-lg ${
                      isPublicAiMode
                        ? 'bg-primary text-white shadow-sm'
                        : 'text-slate-400 hover:text-primary hover:bg-white'
                    }`}
                    title={isPublicAiMode ? '关闭 AI 对话' : '呼出 AI 对话'}
                  >
                    <AtSign size={18} />
                  </button>
                )}
                <div className="relative">
                  <button
                    onClick={() => setIsEmojiOpen((current) => !current)}
                  className={`p-2 transition-colors rounded-lg ${isEmojiOpen ? 'bg-white text-primary shadow-sm' : 'text-slate-400 hover:text-primary hover:bg-white'}`}
                  title="表情"
                >
                  <Smile size={18} />
                </button>

                {isEmojiOpen && (
                  <div className="absolute left-0 bottom-12 z-20 w-[320px] sm:w-[420px] rounded-[28px] border border-slate-100 bg-white shadow-2xl shadow-slate-200/80">
                    <div className="px-4 pt-4 pb-4">
                      <div className="text-xs font-semibold tracking-wide text-slate-400">所有表情</div>
                      <div className="mt-3 max-h-72 overflow-y-auto custom-scrollbar pr-1">
                        <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
                          {ALL_EMOJIS.map((emoji) => (
                            <button
                              key={emoji}
                              onClick={() => handleInsertEmoji(emoji)}
                              className="h-11 rounded-2xl text-[24px] hover:bg-slate-50 transition-colors flex items-center justify-center"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="absolute left-10 bottom-[-7px] h-4 w-4 rotate-45 border-r border-b border-slate-100 bg-white"></div>
                  </div>
                )}
              </div>
            </div>

            <button
              onClick={handleSend}
              disabled={!inputValue.trim() && !pendingAttachment}
              className={`w-9 h-9 lg:w-10 lg:h-10 rounded-full flex items-center justify-center transition-all ${
                inputValue.trim() || pendingAttachment
                  ? 'bg-primary text-white shadow-lg shadow-primary/30 hover:scale-105 active:scale-95'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Send className={`${inputValue.trim() || pendingAttachment ? 'w-4 h-4 lg:w-5 lg:h-5 translate-x-0.5' : 'w-4 h-4 lg:w-5 lg:h-5'}`} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

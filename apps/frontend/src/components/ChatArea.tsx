'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Menu, Paperclip, Send, Smile, Users, User, Bot } from 'lucide-react';
import { useChatStore } from '@/store/useChatStore';
import { useSocket } from '@/hooks/useSocket';
import { MessageItem } from './MessageItems';
import { Attachment, Conversation, Message } from '@shared/types/chat';
import { fetchConversationDetail } from '@/lib/backend';
import { uploadUserAsset } from '@/lib/auth';
import { consumeGuestAiUsage } from '@/lib/guestAccess';
import { checkSensitiveWords } from '@/utils/sensitiveWords';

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
const PUBLIC_AI_PREFIX = '@惊蛰AI ';

function normalizePublicAiPrompt(content: string) {
  return String(content || '')
    .replace(/^@(惊蛰AI|惊蛰)\s*/i, '')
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
    setConversationMessages,
    setGuestAiUsage,
    openLoginPrompt,
  } = useChatStore();
  const { sendMessage, regenerateMessage } = useSocket();
  const [inputValue, setInputValue] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<Attachment | null>(null);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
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
  const currentConversationMessages = currentConversation ? messagesByConversation[currentConversation.id] : undefined;
  const isPublicAiMode = activeScope === 'public' && inputValue.startsWith(PUBLIC_AI_PREFIX);

  useEffect(() => {
    if (!currentConversation) return;
    if (currentConversationMessages) return;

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
  }, [currentConversation, currentConversationMessages, setConversationMessages]);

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
    if (isUploadingAttachment) {
      window.alert('附件还在上传中，请稍候。');
      return;
    }

    const trimmedContent = inputValue.trim();
    if (checkSensitiveWords(trimmedContent)) {
      window.alert('内容包含敏感词，请调整后再发送。');
      return;
    }

    if (!isLoggedIn && activeScope === 'private') {
      openLoginPrompt('quota');
      return;
    }

    if (!isLoggedIn && pendingAttachment) {
      openLoginPrompt('quota');
      return;
    }

    if (!isLoggedIn && activeScope === 'public' && isPublicAiMode) {
      if (guestAiUsage.remaining <= 0) {
        openLoginPrompt('quota');
        return;
      }

      setGuestAiUsage(consumeGuestAiUsage());
    }

    sendMessage(
      currentConversation.id,
      inputValue.trim(),
      pendingAttachment || undefined,
      { expectAi: activeScope === 'private' || (activeScope === 'public' && isPublicAiMode) },
    );
    setInputValue('');
    setPendingAttachment(null);
    setIsEmojiOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePickAttachment = () => {
    if (!isLoggedIn) {
      openLoginPrompt('quota');
      return;
    }
    fileInputRef.current?.click();
  };

  const handleAttachmentChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_UPLOAD_SIZE) {
      window.alert('附件不能超过 1MB。');
      event.target.value = '';
      return;
    }

    setIsUploadingAttachment(true);
    try {
      const uploaded = await uploadUserAsset(file, 'attachments');
      setPendingAttachment({
        kind: file.type.startsWith('image/') ? 'image' : 'file',
        name: file.name,
        url: uploaded.url,
        storagePath: uploaded.storagePath,
        mimeType: file.type,
        size: file.size,
      });
    } catch (error) {
      console.error('Failed to upload attachment:', error);
      window.alert('附件上传失败，请稍后重试。');
      event.target.value = '';
    } finally {
      setIsUploadingAttachment(false);
    }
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

    let shouldPlaceCursorAfterPrefix = false;

    setInputValue((current) => {
      if (current.startsWith(PUBLIC_AI_PREFIX)) {
        return normalizePublicAiPrompt(current);
      }

      shouldPlaceCursorAfterPrefix = true;
      const trimmed = current.trimStart();
      return `${PUBLIC_AI_PREFIX}${trimmed}`;
    });

    setTimeout(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      if (shouldPlaceCursorAfterPrefix) {
        const position = PUBLIC_AI_PREFIX.length;
        textarea.setSelectionRange(position, position);
      }
    }, 0);
  };

  const handleRegenerate = (messageId: string) => {
    const targetIndex = displayedMessages.findIndex((message) => message.id === messageId);
    if (targetIndex <= 0 || !currentConversation) return;

    if (!isLoggedIn) {
      openLoginPrompt('quota');
      return;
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
    <div className="flex-1 flex flex-col bg-brand-chat overflow-hidden relative">
      {isOnlineUsersOpen && activeScope === 'public' && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-brand-text-title/20 backdrop-blur-sm px-4">
          <div className="w-full max-w-sm rounded-3xl bg-white shadow-2xl p-6">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="text-lg font-semibold text-brand-text-title">在线用户</h3>
                <p className="text-sm text-brand-text-sub">{onlineCount} 人在线</p>
              </div>
              <button
                onClick={() => setIsOnlineUsersOpen(false)}
                className="p-2 rounded-xl text-brand-text-sub hover:bg-brand-light transition-colors"
              >
                ×
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto custom-scrollbar space-y-3">
              {onlineUsers.length === 0 ? (
                <div className="rounded-2xl bg-brand-bg px-4 py-6 text-center text-sm text-brand-text-sub">暂无在线用户</div>
              ) : (
                onlineUsers.map((user) => (
                  <div key={user.senderId} className="flex items-center gap-3 rounded-xl bg-brand-bg px-4 py-3">
                    <OnlineUserAvatar name={user.senderName} avatar={user.senderAvatar} />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-brand-text-title truncate">{user.senderName}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <header className="h-16 px-4 lg:px-8 flex items-center justify-between bg-white border-b border-brand-light/50 flex-shrink-0 z-30">
        <div className="flex items-center gap-3">
          <button
            onClick={toggleSidebar}
            className="p-2 -ml-2 text-brand-text-sub hover:bg-brand-bg rounded-lg lg:hidden"
          >
            <Menu size={24} />
          </button>
          <div className="flex flex-col">
            <h2 className="text-sm lg:text-base font-bold text-brand-text-title">
              {currentConversation?.title || (activeScope === 'public' ? '世界大厅' : '新建对话')}
            </h2>
            {activeScope === 'public' ? (
              <button onClick={() => setIsOnlineUsersOpen(true)} className="flex items-center gap-1.5 text-left">
                <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full"></span>
                <span className="text-[10px] text-brand-text-sub font-medium hover:text-brand-primary transition-colors">
                  {onlineCount} 人在线
                </span>
                <Users size={12} className="text-brand-text-sub/40" />
              </button>
            ) : (
              <div className="flex items-center gap-1.5 text-[10px] text-brand-text-sub font-medium">
                <Bot size={12} className="text-brand-primary" />
                私密 AI 空间
              </div>
            )}
          </div>
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 lg:px-8 py-6 space-y-1 custom-scrollbar">
        {activeScope === 'public' && (
          <div className="pt-4 pb-12 flex justify-center">
            <span className="inline-flex items-center rounded-full bg-brand-bg px-4 py-1.5 text-[11px] text-brand-text-sub font-medium border border-brand-light/20">
              方寸之间，惊蛰乍起。欢迎来到世界大厅
            </span>
          </div>
        )}

        {decoratedMessages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm text-brand-text-sub">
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
      </div>

      <div className="p-4 lg:p-8 pt-0">
        <div
          ref={emojiPanelRef}
          className="bg-white border border-slate-200 rounded-2xl flex flex-col focus-within:ring-2 focus-within:ring-brand-primary/10 focus-within:border-brand-primary/20 focus-within:shadow-[0_0_15px_rgba(42,82,67,0.02)] transition-all duration-300"
        >
          <input ref={fileInputRef} type="file" className="hidden" onChange={handleAttachmentChange} />

          {pendingAttachment && (
            <div className="px-4 lg:px-6 pt-4 rounded-t-2xl">
              <div className="flex items-center gap-3 rounded-xl border border-brand-light bg-brand-bg px-3 py-2">
                {pendingAttachment.kind === 'image' ? (
                  <img
                    src={pendingAttachment.url || pendingAttachment.dataUrl}
                    alt={pendingAttachment.name}
                    className="w-12 h-12 rounded-lg object-cover border border-brand-light"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-white border border-brand-light flex items-center justify-center text-xs text-brand-text-sub">
                    文件
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-brand-text-title truncate">{pendingAttachment.name}</div>
                  <div className="text-xs text-brand-text-sub">{formatAttachmentSize(pendingAttachment.size)}</div>
                </div>

                <button
                  onClick={handleClearAttachment}
                  className="p-2 text-brand-text-sub hover:text-brand-text-title transition-colors"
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
              ? '输入消息，或 @惊蛰AI 唤醒灵感...'
              : '向惊蛰发送消息...'}
            className={`w-full px-4 lg:px-6 py-4 resize-none bg-transparent outline-none text-[14.5px] leading-relaxed placeholder:text-brand-text-sub/50 min-h-[60px] lg:min-h-[100px] ${!pendingAttachment ? 'rounded-t-2xl' : ''}`}
            rows={2}
          />

          {!isLoggedIn && (
            <div className="px-4 lg:px-6 pb-1 text-[11px] text-brand-text-sub">
              游客可直接参与世界大厅；登录后可解锁私有会话、上传附件和更多 AI 次数。
            </div>
          )}

          <div className="relative px-4 lg:px-6 py-2 flex items-center justify-between border-t border-brand-light/20 bg-brand-bg/10 rounded-b-2xl">
            <div className="flex items-center gap-1">
              <button
                onClick={handlePickAttachment}
                disabled={isUploadingAttachment}
                className="p-2 text-brand-text-sub hover:text-brand-primary transition-colors hover:bg-white rounded-lg"
                title="上传附件"
              >
                <Paperclip size={18} />
              </button>
              {activeScope === 'public' && (
                <button
                  onClick={handleTogglePublicAi}
                  className={`p-2 transition-colors rounded-lg ${
                    isPublicAiMode
                      ? 'bg-brand-primary text-white'
                      : 'text-brand-text-sub hover:text-brand-secondary hover:bg-white'
                  }`}
                  title={isPublicAiMode ? '关闭 AI 对话' : '呼出 AI 对话'}
                >
                  <AtSign size={18} />
                </button>
              )}
              <div className="relative">
                <button
                  onClick={() => setIsEmojiOpen((current) => !current)}
                  className={`p-2 transition-colors rounded-lg ${isEmojiOpen ? 'bg-white text-brand-primary' : 'text-brand-text-sub hover:text-brand-primary hover:bg-white'}`}
                  title="表情"
                >
                  <Smile size={18} />
                </button>

                {isEmojiOpen && (
                  <div className="fixed inset-x-4 bottom-24 z-20 w-auto sm:absolute sm:inset-x-auto sm:bottom-12 sm:left-0 sm:w-[420px] sm:max-w-[calc(100vw-2.5rem)] rounded-3xl border border-slate-200 bg-white shadow-2xl">
                    <div className="max-h-[min(22rem,55vh)] overflow-y-auto overscroll-contain p-4 custom-scrollbar [WebkitOverflowScrolling:touch]">
                      <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
                        {ALL_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            onClick={() => handleInsertEmoji(emoji)}
                            className="h-10 rounded-xl text-[22px] hover:bg-brand-bg transition-colors flex items-center justify-center"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <button
              onClick={handleSend}
              disabled={isUploadingAttachment || (!inputValue.trim() && !pendingAttachment)}
              className={`p-2 transition-all ${
                (inputValue.trim() || pendingAttachment) && !isUploadingAttachment
                  ? 'text-brand-primary'
                  : 'text-brand-text-sub cursor-not-allowed'
              }`}
            >
              <Send size={20} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

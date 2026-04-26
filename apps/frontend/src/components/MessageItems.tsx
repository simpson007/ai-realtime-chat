'use client';

import React, { useState } from 'react';
import { Copy, RotateCcw, User, Sparkles, Check } from 'lucide-react';
import { Message } from '@shared/types/chat';

interface MessageItemProps {
  message: Message;
  isMine: boolean;
  merged?: boolean;
  formatTime: (ts: number) => string;
  canRegenerate?: boolean;
  onRegenerate?: (messageId: string) => void;
}

function AttachmentContent({ message }: { message: Message }) {
  if (!message.attachment) return null;

  if (message.attachment.kind === 'image') {
    return (
      <img
        src={message.attachment.url || message.attachment.dataUrl}
        alt={message.attachment.name}
        className="max-w-full max-h-72 rounded-2xl object-cover border border-black/5 mb-3"
      />
    );
  }

  return (
    <a
      href={message.attachment.url || message.attachment.dataUrl}
      target="_blank"
      rel="noreferrer"
      className="mb-3 block rounded-xl bg-black/5 px-3 py-2 text-sm hover:bg-black/10"
    >
      {message.attachment.name}
    </a>
  );
}

function SenderAvatar({
  message,
  isAI,
  isMine,
}: {
  message: Message;
  isAI: boolean;
  isMine: boolean;
}) {
  if (!isAI && message.senderAvatar) {
    return (
      <img
        src={message.senderAvatar}
        alt={message.senderName}
        className="w-8 h-8 rounded-xl object-cover border border-brand-light"
      />
    );
  }

  return (
    <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${
      isAI ? 'bg-brand-light text-brand-primary' : isMine ? 'bg-brand-primary text-white' : 'bg-brand-light text-brand-text-sub'
    }`}>
      {isAI ? <Sparkles size={16} /> : <User size={16} />}
    </div>
  );
}

export const MessageItem: React.FC<MessageItemProps> = ({
  message,
  isMine,
  merged,
  formatTime,
  canRegenerate = false,
  onRegenerate,
}) => {
  const [copied, setCopied] = useState(false);
  const isAI = message.senderType === 'ai';
  
  if (message.senderType === 'system') {
    return (
      <div className="flex justify-center my-4">
        <span className="text-[11px] text-brand-text-sub bg-brand-bg px-3 py-1 rounded-full">
          {message.content}
        </span>
      </div>
    );
  }

  const handleCopy = async () => {
    try {
      const text = [message.content, message.attachment?.name ? `附件：${message.attachment.name}` : '']
        .filter(Boolean)
        .join('\n');

      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      console.error('Copy failed:', error);
    }
  };

  return (
    <div className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} mb-6 group animate-in fade-in slide-in-from-bottom-2 duration-300`}>
      {!merged && (
        <div className={`flex items-center gap-2 mb-2 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
          <SenderAvatar message={message} isAI={isAI} isMine={isMine} />
          <div className={`flex items-baseline gap-2 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold text-brand-text-title">
                {isAI ? '惊蛰' : isMine ? '你' : message.senderName}
              </span>
              {isAI && (
                <span className="bg-brand-light text-brand-primary px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold leading-none">
                  AI
                </span>
              )}
            </div>
            <span className="text-[10px] text-brand-text-sub">{formatTime(message.timestamp)}</span>
          </div>
        </div>
      )}

      <div className={`relative max-w-[80%] ${isMine ? 'mr-10' : 'ml-10'}`}>
        <div className={`px-4 py-3 rounded-2xl text-[14.5px] leading-[1.6] transition-all ${
          isMine
            ? 'bg-brand-bubble-user text-white rounded-tr-none'
            : 'bg-brand-bubble-ai text-brand-text-body rounded-tl-none'
        }`}>
          <AttachmentContent message={message} />
          {message.content && <div className="whitespace-pre-wrap break-words">{message.content}</div>}
          {!message.content && !message.attachment && <div className="text-brand-text-sub">暂无内容</div>}
        </div>

        {isAI && !message.isStreaming && (
          <div className="flex items-center gap-1 mt-2 flex-wrap">
            <button
              title="复制"
              onClick={handleCopy}
              className="p-1.5 hover:bg-brand-light rounded-lg text-brand-text-sub transition-colors"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
            {canRegenerate && onRegenerate && (
              <button
                title="重新生成"
                onClick={() => onRegenerate(message.id)}
                className="p-1.5 hover:bg-brand-light rounded-lg text-brand-text-sub transition-colors"
              >
                <RotateCcw size={14} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const TypingIndicator = () => (
  <div className="flex flex-col items-start mb-6 ml-10 animate-in fade-in duration-300">
    <div className="flex items-center gap-2 mb-2">
      <div className="flex items-center gap-1.5">
        <span className="text-sm font-semibold text-brand-text-title">惊蛰</span>
        <span className="bg-brand-light text-brand-primary px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold leading-none">AI</span>
      </div>
      <span className="text-[10px] text-brand-text-sub italic">正在输入...</span>
    </div>
    <div className="px-4 py-3 bg-brand-bubble-ai rounded-2xl rounded-tl-none">
      <div className="flex gap-1.5">
        <div className="w-2 h-2 bg-brand-primary/20 rounded-full animate-bounce [animation-delay:-0.3s]"></div>
        <div className="w-2 h-2 bg-brand-primary/20 rounded-full animate-bounce [animation-delay:-0.15s]"></div>
        <div className="w-2 h-2 bg-brand-primary/20 rounded-full animate-bounce"></div>
      </div>
    </div>
  </div>
);

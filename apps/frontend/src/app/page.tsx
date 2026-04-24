'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useChatStore } from '@/store/useChatStore';
import { useSocket } from '@/hooks/useSocket';
import { checkSensitiveWords } from '@/utils/sensitiveWords';
import {
  Send,
  User,
  Sparkles,
  Users,
  AtSign,
  FileText,
  Smile,
  FolderOpen,
  Mic,
  MicOff,
  Check,
  X,
} from 'lucide-react';
import { Message } from '@shared/types/chat';

const MERGE_WINDOW_MS = 2 * 60 * 1000;
const MAX_UPLOAD_SIZE = 2 * 1024 * 1024; // 2MB
const MAX_USERNAME_LENGTH = 20;
const EMOJIS = [
  '😀','😁','😂','🤣','😊','😍','😘','😎','🤔','😴',
  '😭','😡','🥰','🤗','🙄','😏','😅','😇','🤩','🥳',
  '👍','👎','👏','🙏','💪','🎉','🔥','❤️','💔','✨',
  '🚀','💡','📌','✅','❌','⚡','🌟','🎁','☕','🍕',
];

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

interface BrowserSpeechRecognitionResultLike {
  0: {
    transcript: string;
  };
  isFinal: boolean;
}

interface BrowserSpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResultLike>;
}

interface BrowserSpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: BrowserSpeechRecognitionEventLike) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

declare global {
  interface Window {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  }
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function Home() {
  const { messages, myId, myName, isConnected, onlineCount } = useChatStore();
  const { sendMessage, updateMyName } = useSocket();
  const [inputValue, setInputValue] = useState('');
  const [isMounted, setIsMounted] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceBaseRef = useRef('');
  const voiceTextRef = useRef('');

  const displayOnline = Math.max(onlineCount, isConnected ? 1 : 0);

  const showToast = (msg: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
  };

  const openNameEditor = () => {
    setDraftName(myName);
    setIsEditingName(true);
  };

  const handleSaveName = () => {
    const ok = updateMyName(draftName);
    if (!ok) {
      showToast('名称不能为空');
      return;
    }
    setIsEditingName(false);
    showToast('昵称已更新');
  };

  const handleFilePicked = async (file: File | null, kind: 'image' | 'file') => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_SIZE) {
      showToast(`文件过大（上限 ${formatBytes(MAX_UPLOAD_SIZE)}）`);
      return;
    }
    try {
      const dataUrl = await readAsDataURL(file);
      sendMessage(kind === 'image' ? `[图片] ${file.name}` : `[文件] ${file.name}`, {
        kind,
        name: file.name,
        dataUrl,
        size: file.size,
      });
      showToast(kind === 'image' ? '图片已发送' : '文件已发送');
    } catch {
      showToast('读取文件失败');
    }
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      return;
    }

    const RecognitionCtor =
      window.SpeechRecognition ?? window.webkitSpeechRecognition;

    if (!RecognitionCtor) {
      showToast('当前浏览器不支持语音输入');
      return;
    }

    const recognition = new RecognitionCtor();
    voiceBaseRef.current = inputValue ? `${inputValue}${/\s$/.test(inputValue) ? '' : ' '}` : '';
    voiceTextRef.current = '';

    recognition.lang = 'zh-CN';
    recognition.interimResults = true;
    recognition.continuous = true;

    recognition.onresult = (event) => {
      let finalText = voiceTextRef.current;
      let interimText = '';

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalText += transcript;
        } else {
          interimText += transcript;
        }
      }

      voiceTextRef.current = finalText;
      setInputValue(`${voiceBaseRef.current}${finalText}${interimText}`.trim());
    };

    recognition.onerror = (event) => {
      setIsListening(false);
      recognitionRef.current = null;

      if (event.error !== 'aborted') {
        showToast(event.error === 'not-allowed' ? '请先允许麦克风权限' : '语音输入失败');
      }
    };

    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
      if (voiceTextRef.current) {
        showToast('语音已转成文字');
      }
    };

    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
    showToast('正在语音输入...');
  };

  useEffect(() => {
    setIsMounted(true);
    setVoiceSupported(!!(window.SpeechRecognition || window.webkitSpeechRecognition));
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    const handleBlocked = (event: Event) => {
      const customEvent = event as CustomEvent<{ word?: string; reason?: string }>;
      const matchedWord = customEvent.detail?.word;
      showToast(
        matchedWord ? `包含违禁词“${matchedWord}”，已禁止发送` : customEvent.detail?.reason || '内容包含违禁词，已禁止发送',
      );
    };

    window.addEventListener('chat-send-blocked', handleBlocked as EventListener);
    return () => {
      window.removeEventListener('chat-send-blocked', handleBlocked as EventListener);
    };
  }, []);

  useEffect(() => {
    if (isEditingName) {
      window.setTimeout(() => nameInputRef.current?.focus(), 0);
    }
  }, [isEditingName]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [messages]);

  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = '0px';
    element.style.height = `${Math.min(element.scrollHeight, 144)}px`;
  }, [inputValue]);

  const handleSend = () => {
    const content = inputValue.trim();
    if (!content) return;

    const matchedWord = checkSensitiveWords(content);
    if (matchedWord) {
      showToast(`包含违禁词“${matchedWord}”，已禁止发送`);
      return;
    }

    sendMessage(inputValue);
    setInputValue('');
    setEmojiOpen(false);
  };

  const formatTime = (timestamp: number) => {
    if (!isMounted) return '';
    return new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  const isMine = (msg: Message) =>
    msg.senderType === 'user' && (
      (!!myId && !!msg.senderId && msg.senderId === myId) ||
      (!!myName && !msg.senderId && msg.senderName === myName)
    );

  // 消息合并：连续同一发送者，且间隔 < MERGE_WINDOW_MS，则隐藏头像与昵称
  const decorated = useMemo(() => {
    return messages.map((msg, i) => {
      const prev = messages[i - 1];
      const merged =
        !!prev &&
        prev.senderType === msg.senderType &&
        prev.senderName === msg.senderName &&
        msg.senderType !== 'system' &&
        msg.timestamp - prev.timestamp < MERGE_WINDOW_MS;
      return { msg, merged };
    });
  }, [messages]);

  const atAiActive = /@ai\b/i.test(inputValue);
  const canSend = !!inputValue.trim();

  const insertAtAi = () => {
    const v = inputValue;
    const next = /@ai\b/i.test(v)
      ? v.replace(/@ai\b\s*/i, '').replace(/^\s+/, '')
      : v.trim().length === 0
        ? '@AI '
        : `@AI ${v}`;
    setInputValue(next);
    inputRef.current?.focus();
  };

  return (
    <main className="flex h-dvh flex-col items-stretch justify-start overflow-hidden bg-[#f8fafc] p-0 font-sans md:min-h-screen md:h-auto md:items-center md:justify-center md:overflow-visible md:p-8">
      <div className="relative flex h-dvh w-full max-w-none flex-col overflow-hidden bg-white/80 backdrop-blur-xl md:h-[85vh] md:min-h-0 md:max-w-4xl md:rounded-[2rem] md:border md:border-white/50 md:shadow-2xl">
        {/* 装饰背景 */}
        <div className="absolute top-[-10%] right-[-5%] w-64 h-64 bg-indigo-400/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-[-5%] left-[-5%] w-80 h-80 bg-purple-400/10 rounded-full blur-3xl pointer-events-none" />

        {/* Header */}
        <header className="fixed inset-x-0 top-0 z-30 flex items-center justify-between bg-gradient-to-r from-indigo-600 to-purple-600 px-6 py-5 text-white shadow-lg md:sticky md:top-0 md:z-20">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-xl backdrop-blur-md flex items-center justify-center">
              <Sparkles className="w-6 h-6 text-white" size={24} />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">AI 混合全栈空间</h1>
              <p className="text-[10px] text-indigo-100 flex items-center gap-1.5 mt-0.5">
                {isConnected ? (
                  <>
                    <span className="w-1.5 h-1.5 bg-green-400 rounded-full shadow-[0_0_6px_rgba(74,222,128,0.8)]" />
                    <button
                      type="button"
                      onClick={openNameEditor}
                      className="inline-flex items-center rounded-md px-1.5 py-0.5 transition hover:bg-white/10"
                      title="修改昵称"
                    >
                      <span>在线 · {myName || '连接中'}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <span className="w-1.5 h-1.5 bg-amber-300 rounded-full animate-pulse" />
                    <span>正在实时连接中...</span>
                  </>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div
              title="当前在线人数"
              className="flex items-center gap-1.5 text-indigo-100"
            >
              <Users size={14} />
              <span className="text-[11px] font-medium">在线</span>
              <span className="text-[13px] font-bold tabular-nums text-white">
                {displayOnline > 0 ? displayOnline : '—'}
              </span>
            </div>
          </div>
        </header>

        {/* 消息列表 */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-6 py-5 pt-[104px] pb-[188px] space-y-2 bg-transparent custom-scrollbar md:pt-5 md:pb-5"
        >
          {decorated.map(({ msg, merged }) => {
            if (msg.senderType === 'system') {
              return (
                <div key={msg.id} className="flex justify-center py-1">
                  <span className="text-[11px] text-slate-400 bg-slate-100/70 px-3 py-1 rounded-full">
                    {msg.content}
                  </span>
                </div>
              );
            }

            const mine = isMine(msg);
            const isAI = msg.senderType === 'ai';
            const alignRight = mine;

            return (
              <div
                key={msg.id}
                className={`flex ${alignRight ? 'justify-end' : 'justify-start'} ${
                  merged ? 'mt-1' : 'mt-4'
                } animate-in fade-in slide-in-from-bottom-1 duration-200`}
              >
                <div
                  className={`flex max-w-[85%] md:max-w-[70%] items-start gap-2.5 ${
                    alignRight ? 'flex-row-reverse' : 'flex-row'
                  }`}
                >
                  {/* 头像：合并时占位保持缩进 */}
                  <div className="w-9 flex-shrink-0">
                    {!merged && (
                      <div
                        className={`w-9 h-9 rounded-2xl flex items-center justify-center shadow-sm transition-all hover:scale-105 ${
                          isAI
                            ? 'bg-gradient-to-br from-indigo-500 via-purple-500 to-fuchsia-500 text-white ring-2 ring-purple-200'
                            : mine
                              ? 'bg-gradient-to-br from-indigo-500 to-indigo-700 text-white'
                              : 'bg-white border border-slate-200 text-slate-600'
                        }`}
                      >
                        {isAI ? <Sparkles size={18} /> : mine ? <User size={18} /> : <User size={18} />}
                      </div>
                    )}
                  </div>

                  <div className={`flex flex-col ${alignRight ? 'items-end' : 'items-start'}`}>
                    {!merged && (
                      <div className="flex items-center gap-2 mb-1 px-1">
                        <span
                          className={`text-[11px] font-semibold uppercase tracking-wider ${
                            isAI ? 'text-purple-600' : mine ? 'text-indigo-600' : 'text-slate-500'
                          }`}
                        >
                          {mine ? '我' : msg.senderName}
                        </span>
                        <span className="text-[10px] text-slate-400 font-medium">
                          {formatTime(msg.timestamp)}
                        </span>
                      </div>
                    )}

                    {msg.attachment?.kind === 'image' ? (
                      <a
                        href={msg.attachment.dataUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`group/img relative block overflow-hidden shadow-sm transition-all hover:shadow-md ${
                          merged
                            ? 'rounded-2xl'
                            : alignRight
                              ? 'rounded-2xl rounded-tr-md'
                              : 'rounded-2xl rounded-tl-md'
                        }`}
                      >
                        <img
                          src={msg.attachment.dataUrl}
                          alt={msg.attachment.name}
                          className="block max-w-[260px] max-h-[260px] object-cover"
                        />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/65 via-black/30 to-transparent px-2.5 pt-6 pb-1.5 text-[10.5px] text-white opacity-0 transition group-hover/img:opacity-100">
                          <span className="truncate">{msg.attachment.name}</span>
                          <span className="flex-shrink-0 text-white/70">· {formatBytes(msg.attachment.size)}</span>
                        </div>
                      </a>
                    ) : (
                      <div
                        className={`relative px-4 py-2.5 text-[14px] leading-relaxed shadow-sm transition-all ${
                          mine
                            ? `bg-gradient-to-br from-indigo-500 to-purple-600 text-white ${
                                merged ? 'rounded-2xl' : 'rounded-2xl rounded-tr-md'
                              }`
                            : isAI
                              ? `bg-purple-50/80 border border-purple-100 text-slate-800 ring-1 ring-purple-50 ${
                                  merged ? 'rounded-2xl' : 'rounded-2xl rounded-tl-md'
                                }`
                              : `bg-slate-100 text-slate-800 ${
                                  merged ? 'rounded-2xl' : 'rounded-2xl rounded-tl-md'
                                }`
                        }`}
                      >
                        {msg.attachment?.kind === 'file' ? (
                          <a
                            href={msg.attachment.dataUrl}
                            download={msg.attachment.name}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg ${
                              mine ? 'bg-white/15 hover:bg-white/25' : 'bg-white hover:bg-slate-50 border border-slate-200'
                            } transition`}
                          >
                            <div className={`p-2 rounded-md ${mine ? 'bg-white/25' : 'bg-indigo-50 text-indigo-600'}`}>
                              <FileText size={18} />
                            </div>
                            <div className="min-w-0">
                              <div className={`text-[13px] font-medium truncate max-w-[200px] ${mine ? 'text-white' : 'text-slate-800'}`}>
                                {msg.attachment.name}
                              </div>
                              <div className={`text-[11px] ${mine ? 'text-indigo-100' : 'text-slate-500'}`}>
                                {formatBytes(msg.attachment.size)}
                              </div>
                            </div>
                          </a>
                        ) : (
                          <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                        )}
                        {!!msg.isStreaming && (
                          <span className="inline-flex gap-1 ml-2 align-middle">
                            <span className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" />
                            <span className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce [animation-delay:0.2s]" />
                            <span className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce [animation-delay:0.4s]" />
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 输入区 */}
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-100 bg-white/92 px-6 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] backdrop-blur-md md:static md:z-10 md:border-t md:bg-white/60 md:px-6 md:pt-3 md:pb-5">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null, 'file')}
          />
          {/* 表情面板 */}
          {emojiOpen && (
            <div className="max-w-3xl mx-auto mb-3 p-3 bg-white rounded-2xl border border-slate-200 shadow-sm animate-in fade-in slide-in-from-bottom-1 duration-200">
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-[11px] text-slate-500 font-medium">点击添加表情</span>
                <button
                  onClick={() => setEmojiOpen(false)}
                  className="p-1 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="grid grid-cols-10 gap-1">
                {EMOJIS.map((e) => (
                  <button
                    key={e}
                    onClick={() => {
                      setInputValue((v) => v + e);
                      inputRef.current?.focus();
                    }}
                    className="text-xl py-1.5 rounded-lg hover:bg-indigo-50 transition"
                  >
                    {e}
                  </button>
                ))}
              </div>
            </div>
          )}
          {/* 指令模式提示：仅在 @AI 激活时出现 */}
          {atAiActive && (
            <div className="flex items-center justify-center max-w-3xl mx-auto mb-2 px-1">
              <span className="text-[10px] font-bold text-white bg-gradient-to-r from-indigo-500 to-purple-500 px-2 py-0.5 rounded-full uppercase tracking-wider animate-in fade-in">
                指令模式 · @AI
              </span>
            </div>
          )}

          <div className="relative mx-auto max-w-3xl group">
            <div
              className={`absolute -inset-1 bg-gradient-to-r from-emerald-400 via-green-400 to-emerald-500 rounded-[1.75rem] blur transition duration-300 ${
                atAiActive ? 'opacity-35' : 'opacity-10 group-focus-within:opacity-25'
              }`}
            />
            <div
              className={`relative overflow-hidden rounded-[1.6rem] border bg-white/95 px-4 py-3 shadow-[0_16px_36px_rgba(15,23,42,0.08)] transition-all ${
                atAiActive ? 'border-emerald-400' : 'border-slate-200 focus-within:border-emerald-400'
              }`}
            >
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setEmojiOpen((v) => !v)}
                    title="表情"
                    className={`rounded-xl p-2.5 transition ${
                      emojiOpen
                        ? 'bg-emerald-50 text-emerald-600'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                  >
                    <Smile size={19} />
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    title="上传文件"
                    className="rounded-xl p-2.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                  >
                    <FolderOpen size={19} />
                  </button>
                  <button
                    onClick={toggleVoiceInput}
                    title={voiceSupported ? (isListening ? '停止语音输入' : '语音输入') : '当前浏览器不支持语音输入'}
                    className={`rounded-xl p-2.5 transition ${
                      isListening
                        ? 'bg-emerald-50 text-emerald-600'
                        : voiceSupported
                          ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                          : 'cursor-not-allowed text-slate-300'
                    }`}
                    disabled={!voiceSupported && !isListening}
                  >
                    {isListening ? <MicOff size={19} /> : <Mic size={19} />}
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={insertAtAi}
                    title="@ AI 助手"
                    className={`rounded-xl p-2.5 transition ${
                      atAiActive
                        ? 'bg-emerald-500 text-white'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                    >
                      <AtSign size={18} />
                    </button>
                </div>
              </div>

              <div className="flex items-end gap-3 pt-3">
                <textarea
                  ref={inputRef}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  rows={1}
                  placeholder=""
                  className="max-h-36 min-h-[44px] flex-1 resize-none bg-transparent text-[15px] leading-6 text-slate-700 outline-none placeholder:text-slate-400"
                />

                <button
                  onClick={handleSend}
                  disabled={!canSend}
                  className={`mb-1 flex h-10 min-w-[76px] items-center justify-center rounded-2xl px-4 text-sm font-semibold transition-all active:scale-95 ${
                    canSend
                      ? 'bg-[#07c160] text-white shadow-[0_10px_24px_rgba(7,193,96,0.28)] hover:brightness-105'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <span className="mr-1">发送</span>
                  <Send size={16} />
                </button>
              </div>

              <div className="mt-2 flex items-center justify-end text-[11px] text-slate-400">
                <span className="tabular-nums">{inputValue.length}/2000</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {toast && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 px-4 py-2 bg-slate-900/90 text-white text-sm rounded-full shadow-lg backdrop-blur-md z-50 animate-in fade-in slide-in-from-top-2 duration-200">
          {toast}
        </div>
      )}

      {isEditingName && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/25 px-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-[1.5rem] border border-white/50 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">修改昵称</h2>
                <p className="mt-1 text-sm text-slate-500">这个名称会保存在当前浏览器中。</p>
              </div>
              <button
                type="button"
                onClick={() => setIsEditingName(false)}
                className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4">
              <input
                ref={nameInputRef}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value.slice(0, MAX_USERNAME_LENGTH))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveName();
                  }
                  if (e.key === 'Escape') {
                    setIsEditingName(false);
                  }
                }}
                placeholder="输入你的昵称"
                className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-800 outline-none transition focus:border-emerald-400"
              />
              <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
                <span>支持中文、英文和数字</span>
                <span>{draftName.trim().length}/{MAX_USERNAME_LENGTH}</span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditingName(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveName}
                className="inline-flex items-center gap-1 rounded-xl bg-[#07c160] px-4 py-2 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(7,193,96,0.22)] transition hover:brightness-105"
              >
                <Check size={15} />
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx global>{`
        svg {
          width: 1em;
          height: 1em;
          display: inline-block;
          flex-shrink: 0;
        }
      `}</style>
    </main>
  );
}

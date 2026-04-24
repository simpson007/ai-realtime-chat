import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useChatStore } from '@/store/useChatStore';
import { getSocketServerUrl } from '@/lib/backend';
import { Message } from '@shared/types/chat';

const USERNAME_STORAGE_KEY = 'chat-persistent-username';
const USER_ID_STORAGE_KEY = 'chat-persistent-user-id';
const MAX_USERNAME_LENGTH = 20;

interface ProfileUpdatedPayload {
  senderId: string;
  senderName: string;
}

interface SendBlockedPayload {
  word: string;
  reason: string;
}

function createStableId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `user-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getPersistentUserId() {
  if (typeof window === 'undefined') return '';

  const existing = window.localStorage.getItem(USER_ID_STORAGE_KEY);
  if (existing) return existing;

  const next = createStableId();
  window.localStorage.setItem(USER_ID_STORAGE_KEY, next);
  return next;
}

function generatePersistentUserName(userId: string) {
  return `User_${userId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}

function getPersistentUserName() {
  if (typeof window === 'undefined') return '';

  const existing = window.localStorage.getItem(USERNAME_STORAGE_KEY);
  if (existing) return existing;

  const next = generatePersistentUserName(getPersistentUserId());
  window.localStorage.setItem(USERNAME_STORAGE_KEY, next);
  return next;
}

function normalizeUserName(name: string) {
  return name.trim().slice(0, MAX_USERNAME_LENGTH);
}

export const useSocket = () => {
  const socketRef = useRef<Socket | null>(null);
  const myIdRef = useRef('');
  const myNameRef = useRef('');
  const {
    addMessage,
    updateMessage,
    updateSenderProfile,
    setMessages,
    setMyId,
    setMyName,
    setConnected,
    setOnlineCount,
  } = useChatStore();

  useEffect(() => {
    const persistentId = getPersistentUserId();
    const persistentName = getPersistentUserName();
    myIdRef.current = persistentId;
    myNameRef.current = persistentName;
    setMyId(persistentId);
    setMyName(persistentName);

    const socket = io(getSocketServerUrl(), {
      path: '/socket.io',
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      if (myNameRef.current) {
        setMyName(myNameRef.current);
      }
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('load_history', (history: Message[]) => {
      setMessages(history);
    });

    socket.on('server_broadcast_message', (message: Message) => {
      addMessage(message);
    });

    socket.on('online_count', (n: number) => setOnlineCount(n));

    socket.on('profile_updated', (data: ProfileUpdatedPayload) => {
      updateSenderProfile(data.senderId, data.senderName);
      if (data.senderId === myIdRef.current) {
        myNameRef.current = data.senderName;
        setMyName(data.senderName);
      }
    });

    socket.on('send_blocked', (data: SendBlockedPayload) => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent<SendBlockedPayload>('chat-send-blocked', { detail: data }));
      }
    });

    socket.on('ai_stream_chunk', (data: { id: string; chunk: string; isFinal: boolean }) => {
      const state = useChatStore.getState();
      const existingMsg = state.messages.find((m) => m.id === data.id);

      if (existingMsg) {
        updateMessage(data.id, existingMsg.content + data.chunk, !data.isFinal);
      } else {
        addMessage({
          id: data.id,
          senderType: 'ai',
          senderName: 'AI助手',
          content: data.chunk,
          timestamp: Date.now(),
          isStreaming: !data.isFinal,
        });
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [addMessage, updateMessage, updateSenderProfile, setMessages, setMyId, setMyName, setConnected, setOnlineCount]);

  const sendMessage = (content: string, attachment?: import('@shared/types/chat').Attachment) => {
    if (socketRef.current) {
      socketRef.current.emit('client_send_message', {
        senderId: myIdRef.current || getPersistentUserId(),
        senderType: 'user',
        senderName: myNameRef.current || getPersistentUserName(),
        content,
        isStreaming: false,
        ...(attachment ? { attachment } : {}),
      });
    }
  };

  const clearContext = () => {
    socketRef.current?.emit('clear_context', {
      senderId: myIdRef.current,
    });
  };

  const updateMyName = (nextName: string) => {
    const normalized = normalizeUserName(nextName);
    if (!normalized || typeof window === 'undefined') return false;

    window.localStorage.setItem(USERNAME_STORAGE_KEY, normalized);
    myNameRef.current = normalized;
    setMyName(normalized);
    updateSenderProfile(myIdRef.current, normalized);
    socketRef.current?.emit('client_update_profile', {
      senderId: myIdRef.current,
      senderName: normalized,
    });
    return true;
  };

  return { sendMessage, clearContext, updateMyName };
};

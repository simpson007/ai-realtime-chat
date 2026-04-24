import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useChatStore } from '@/store/useChatStore';
import { getSocketServerUrl } from '@/lib/backend';
import { getGuestAiUsage, isLoggedIn } from '@/lib/guestAccess';
import { Message, OnlineUser } from '@shared/types/chat';

const USERNAME_STORAGE_KEY = 'chat-persistent-username';
const USER_ID_STORAGE_KEY = 'chat-persistent-user-id';
const USER_AVATAR_STORAGE_KEY = 'chat-persistent-user-avatar';
const USER_INVISIBLE_STORAGE_KEY = 'chat-invisible-mode';
const MAX_USERNAME_LENGTH = 20;

interface ProfileUpdatedPayload {
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  isInvisible?: boolean;
}

interface SendBlockedPayload {
  word: string;
  reason: string;
}

interface UpdateMyProfilePayload {
  name: string;
  avatar?: string;
}

interface UpdateVisibilityPayload {
  isInvisible: boolean;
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

function getPersistentUserAvatar() {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(USER_AVATAR_STORAGE_KEY) || '';
}

function getPersistentInvisibleMode() {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(USER_INVISIBLE_STORAGE_KEY) === 'true';
}

export const useSocket = () => {
  const socketRef = useRef<Socket | null>(null);
  const myIdRef = useRef('');
  const myNameRef = useRef('');
  const myAvatarRef = useRef('');
  const isInvisibleRef = useRef(false);
  const {
    addMessage,
    updateMessage,
    updateSenderProfile,
    setMyId,
    setMyName,
    setMyAvatar,
    setInvisibleMode,
    setConnected,
    setOnlineCount,
    setOnlineUsers,
    setIsAiTyping,
    setAuthState,
    setGuestAiUsage,
  } = useChatStore();

  useEffect(() => {
    const persistentId = getPersistentUserId();
    const persistentName = getPersistentUserName();
    const persistentAvatar = getPersistentUserAvatar();
    const persistentInvisible = getPersistentInvisibleMode();

    myIdRef.current = persistentId;
    myNameRef.current = persistentName;
    myAvatarRef.current = persistentAvatar;
    isInvisibleRef.current = persistentInvisible;

    setMyId(persistentId);
    setMyName(persistentName);
    setMyAvatar(persistentAvatar);
    setInvisibleMode(persistentInvisible);
    setAuthState(isLoggedIn());
    setGuestAiUsage(getGuestAiUsage());

    const socket = io(getSocketServerUrl(), {
      path: '/socket.io',
    });
    socketRef.current = socket;

    const emitProfile = () => {
      socket.emit('client_update_profile', {
        senderId: myIdRef.current,
        senderName: myNameRef.current,
        senderAvatar: myAvatarRef.current,
        isInvisible: isInvisibleRef.current,
      });
    };

    socket.on('connect', () => {
      setConnected(true);
      emitProfile();
    });

    socket.on('disconnect', () => {
      setConnected(false);
      setOnlineUsers([]);
      setOnlineCount(0);
    });

    socket.on('server_broadcast_message', (message: Message) => {
      addMessage(message);
    });

    socket.on('online_count', (count: number) => {
      setOnlineCount(count);
    });

    socket.on('online_users', (users: OnlineUser[]) => {
      setOnlineUsers(users);
    });

    socket.on('profile_updated', (data: ProfileUpdatedPayload) => {
      updateSenderProfile(data.senderId, data.senderName, data.senderAvatar);
      if (data.senderId === myIdRef.current) {
        myNameRef.current = data.senderName;
        myAvatarRef.current = data.senderAvatar || '';
        isInvisibleRef.current = !!data.isInvisible;
        setMyName(data.senderName);
        setMyAvatar(data.senderAvatar || '');
        setInvisibleMode(!!data.isInvisible);
      }
    });

    socket.on('send_blocked', (data: SendBlockedPayload) => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent<SendBlockedPayload>('chat-send-blocked', { detail: data }));
      }
    });

    socket.on('ai_stream_chunk', (data: { id: string; conversationId: string; chunk: string; isFinal: boolean; replace?: boolean }) => {
      const state = useChatStore.getState();

      if (!data.isFinal) {
        setIsAiTyping(true);
      } else {
        setIsAiTyping(false);
      }

      const existingMessages = state.messagesByConversation[data.conversationId] || [];
      const existingMessage = existingMessages.find((message) => message.id === data.id);

      if (existingMessage) {
        updateMessage(
          data.conversationId,
          data.id,
          data.replace ? data.chunk : existingMessage.content + data.chunk,
          !data.isFinal,
        );
      } else {
        addMessage({
          id: data.id,
          conversationId: data.conversationId,
          conversationScope: 'private',
          senderType: 'ai',
          senderName: '星灵 [AI]',
          senderAvatar: '',
          content: data.chunk,
          timestamp: Date.now(),
          isStreaming: !data.isFinal,
        });
      }
    });

    const handleProfileUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<UpdateMyProfilePayload>;
      const normalized = normalizeUserName(customEvent.detail?.name || '');
      if (!normalized || typeof window === 'undefined') return;

      window.localStorage.setItem(USERNAME_STORAGE_KEY, normalized);
      if (customEvent.detail?.avatar !== undefined) {
        window.localStorage.setItem(USER_AVATAR_STORAGE_KEY, customEvent.detail.avatar);
      }

      myNameRef.current = normalized;
      myAvatarRef.current = customEvent.detail?.avatar !== undefined ? customEvent.detail.avatar : myAvatarRef.current;
      setMyName(normalized);
      if (customEvent.detail?.avatar !== undefined) {
        setMyAvatar(customEvent.detail.avatar);
      }
      updateSenderProfile(myIdRef.current, normalized, customEvent.detail?.avatar);
      emitProfile();
    };

    const handleVisibilityUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<UpdateVisibilityPayload>;
      const nextInvisible = !!customEvent.detail?.isInvisible;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(USER_INVISIBLE_STORAGE_KEY, String(nextInvisible));
      }
      isInvisibleRef.current = nextInvisible;
      setInvisibleMode(nextInvisible);
      emitProfile();
    };

    window.addEventListener('chat-update-my-profile', handleProfileUpdate);
    window.addEventListener('chat-update-visibility', handleVisibilityUpdate);

    return () => {
      window.removeEventListener('chat-update-my-profile', handleProfileUpdate);
      window.removeEventListener('chat-update-visibility', handleVisibilityUpdate);
      socket.disconnect();
    };
  }, [addMessage, updateMessage, updateSenderProfile, setMyId, setMyName, setMyAvatar, setInvisibleMode, setConnected, setOnlineCount, setOnlineUsers, setIsAiTyping, setAuthState, setGuestAiUsage]);

  const sendMessage = (conversationId: string, content: string, attachment?: import('@shared/types/chat').Attachment) => {
    if (!socketRef.current) return;

    const activeScope = conversationId === 'public-lobby' ? 'public' : 'private';
    socketRef.current.emit('client_send_message', {
      conversationId,
      conversationScope: activeScope,
      senderId: myIdRef.current || getPersistentUserId(),
      senderType: 'user',
      senderName: myNameRef.current || getPersistentUserName(),
      senderAvatar: myAvatarRef.current || getPersistentUserAvatar(),
      content,
      isStreaming: false,
      ...(attachment ? { attachment } : {}),
    });
  };

  const regenerateMessage = (conversationId: string, messageId: string) => {
    if (!socketRef.current) return;

    socketRef.current.emit('client_regenerate_ai_message', {
      conversationId,
      messageId,
      senderId: myIdRef.current || getPersistentUserId(),
    });
  };

  return { sendMessage, regenerateMessage };
};

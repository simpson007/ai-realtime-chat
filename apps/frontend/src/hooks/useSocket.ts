import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { Message, OnlineUser } from '@shared/types/chat';
import { getSocketServerUrl } from '@/lib/backend';
import { useChatStore } from '@/store/useChatStore';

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

export const useSocket = () => {
  const socketRef = useRef<Socket | null>(null);
  const myIdRef = useRef('');
  const myNameRef = useRef('');
  const myAvatarRef = useRef('');
  const isInvisibleRef = useRef(false);

  const accessToken = useChatStore((state) => state.accessToken);
  const authStatus = useChatStore((state) => state.authStatus);
  const myId = useChatStore((state) => state.myId);
  const myName = useChatStore((state) => state.myName);
  const myAvatar = useChatStore((state) => state.myAvatar);
  const isInvisible = useChatStore((state) => state.isInvisible);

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
  } = useChatStore();

  useEffect(() => {
    myIdRef.current = myId;
    myNameRef.current = myName;
    myAvatarRef.current = myAvatar;
    isInvisibleRef.current = isInvisible;
  }, [isInvisible, myAvatar, myId, myName]);

  useEffect(() => {
    if (authStatus === 'loading' || !myId) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setConnected(false);
      setOnlineUsers([]);
      setOnlineCount(0);
      return;
    }

    const socket = io(getSocketServerUrl(), {
      path: '/socket.io',
      auth: {
        ...(accessToken ? { token: accessToken } : {}),
        guestId: myId,
        guestName: myName || '游客',
        guestAvatar: myAvatar || '',
      },
    });
    socketRef.current = socket;

    const emitProfile = () => {
      socket.emit('client_update_profile', {
        senderName: myNameRef.current,
        senderAvatar: myAvatarRef.current,
        isInvisible: isInvisibleRef.current,
      });
    };

    socket.on('connect', () => {
      setConnected(true);
      if (authStatus === 'authenticated') {
        emitProfile();
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
      setOnlineUsers([]);
      setOnlineCount(0);
    });

    socket.on('connect_error', () => {
      setConnected(false);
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
          senderName: '惊蛰 [AI]',
          senderAvatar: '',
          content: data.chunk,
          timestamp: Date.now(),
          isStreaming: !data.isFinal,
        });
      }
    });

    const handleProfileUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<UpdateMyProfilePayload>;
      const normalized = customEvent.detail?.name?.trim().slice(0, 20) || '';
      if (!normalized) return;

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
  }, [accessToken, addMessage, authStatus, myAvatar, myId, myName, setConnected, setInvisibleMode, setIsAiTyping, setMyAvatar, setMyId, setMyName, setOnlineCount, setOnlineUsers, updateMessage, updateSenderProfile]);

  const sendMessage = (conversationId: string, content: string, attachment?: import('@shared/types/chat').Attachment) => {
    if (!socketRef.current) return;

    const activeScope = conversationId === 'public-lobby' ? 'public' : 'private';
    socketRef.current.emit('client_send_message', {
      conversationId,
      conversationScope: activeScope,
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
    });
  };

  return { sendMessage, regenerateMessage };
};

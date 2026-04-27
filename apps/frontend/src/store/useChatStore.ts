import { create } from 'zustand';
import { Conversation, Message, OnlineUser } from '@shared/types/chat';
import { GuestAiUsage, LoginPromptReason } from '@/lib/guestAccess';

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface ChatState {
  authStatus: AuthStatus;
  accessToken: string;
  userEmail: string;
  publicConversation: Conversation | null;
  privateConversations: Conversation[];
  messagesByConversation: Record<string, Message[]>;
  activeConversationId: string;
  activeScope: 'public' | 'private';
  myId: string;
  myName: string;
  myAvatar: string;
  isInvisible: boolean;
  isConnected: boolean;
  onlineCount: number;
  onlineUsers: OnlineUser[];
  isAiTyping: boolean;
  isSidebarOpen: boolean;
  isLoggedIn: boolean;
  guestAiUsage: GuestAiUsage;
  loginPromptReason: LoginPromptReason | null;

  hydrateConversationOverview: (publicConversation: Conversation, privateConversations: Conversation[]) => void;
  setConversationMessages: (conversationId: string, messages: Message[]) => void;
  removeMessage: (conversationId: string, messageId: string) => void;
  addPrivateConversation: (conversation: Conversation) => void;
  removePrivateConversation: (conversationId: string) => void;
  clearPrivateConversationState: () => void;
  selectConversation: (conversationId: string, scope: 'public' | 'private') => void;
  addMessage: (message: Message) => void;
  updateMessage: (conversationId: string, id: string, content: string, isStreaming: boolean) => void;
  updateSenderProfile: (senderId: string, senderName: string, senderAvatar?: string) => void;
  setMyId: (id: string) => void;
  setMyName: (name: string) => void;
  setMyAvatar: (avatar: string) => void;
  setInvisibleMode: (isInvisible: boolean) => void;
  setConnected: (c: boolean) => void;
  setOnlineCount: (n: number) => void;
  setOnlineUsers: (users: OnlineUser[]) => void;
  setIsAiTyping: (isTyping: boolean) => void;
  setSidebarOpen: (isOpen: boolean) => void;
  toggleSidebar: () => void;
  setAuthLoading: () => void;
  setAuthenticatedSession: (payload: {
    accessToken: string;
    userId: string;
    userEmail: string;
    displayName: string;
    avatarUrl: string;
    isInvisible: boolean;
  }) => void;
  setGuestIdentity: (payload: {
    userId: string;
    displayName: string;
    avatarUrl?: string;
  }) => void;
  clearAuthenticatedSession: () => void;
  setAuthState: (isLoggedIn: boolean) => void;
  setGuestAiUsage: (usage: GuestAiUsage) => void;
  openLoginPrompt: (reason: LoginPromptReason) => void;
  closeLoginPrompt: () => void;
}

function stripMentionPrefix(content: string) {
  return String(content || '')
    .trim()
    .replace(/^@[^\s]+\s*/, '')
    .trim();
}

function getMessagePreview(message?: Message) {
  if (!message) return '';

  const content = stripMentionPrefix(message.content);
  if (content) return content.slice(0, 60);

  if (message.attachment?.name) {
    return `[附件] ${message.attachment.name}`;
  }

  return '';
}

function updateConversationPreview(conversation: Conversation, messages: Message[]) {
  const latestMessage = [...messages].reverse().find((message) => getMessagePreview(message)) || messages[messages.length - 1];

  return {
    ...conversation,
    lastMessage: getMessagePreview(latestMessage),
    timestamp: latestMessage?.timestamp || conversation.timestamp || Date.now(),
    messageCount: messages.length,
  };
}

function getDefaultPublicConversation(): Conversation {
  return {
    id: 'public-lobby',
    title: '世界大厅',
    scope: 'public',
    description: '方寸之间，惊蛰乍起',
    timestamp: Date.now(),
    onlineCount: 0,
    isDefault: true,
  };
}

export const useChatStore = create<ChatState>((set) => ({
  authStatus: 'loading',
  accessToken: '',
  userEmail: '',
  publicConversation: getDefaultPublicConversation(),
  privateConversations: [],
  messagesByConversation: {},
  activeConversationId: 'public-lobby',
  activeScope: 'public',
  myId: '',
  myName: '',
  myAvatar: '',
  isInvisible: false,
  isConnected: false,
  onlineCount: 0,
  onlineUsers: [],
  isAiTyping: false,
  isSidebarOpen: false,
  isLoggedIn: false,
  guestAiUsage: {
    dateKey: '',
    used: 0,
    remaining: 5,
    limit: 5,
  },
  loginPromptReason: null,

  hydrateConversationOverview: (publicConversation, privateConversations) =>
    set((state) => ({
      publicConversation: {
        ...publicConversation,
        onlineCount: state.onlineCount,
      },
      privateConversations,
      activeConversationId:
        state.activeScope === 'public'
          ? publicConversation.id
          : state.activeConversationId,
    })),

  setConversationMessages: (conversationId, messages) =>
    set((state) => {
      const nextMessagesByConversation = {
        ...state.messagesByConversation,
        [conversationId]: messages,
      };

      const nextPublicConversation =
        state.publicConversation?.id === conversationId
          ? updateConversationPreview(state.publicConversation, messages)
          : state.publicConversation;

      const nextPrivateConversations = state.privateConversations.map((conversation) =>
        conversation.id === conversationId ? updateConversationPreview(conversation, messages) : conversation
      );

      return {
        messagesByConversation: nextMessagesByConversation,
        publicConversation: nextPublicConversation,
        privateConversations: nextPrivateConversations,
      };
    }),

  removeMessage: (conversationId, messageId) =>
    set((state) => {
      const existingMessages = state.messagesByConversation[conversationId] || [];
      const nextMessages = existingMessages.filter((message) => message.id !== messageId);
      if (nextMessages.length === existingMessages.length) {
        return state;
      }

      const nextPublicConversation =
        state.publicConversation?.id === conversationId
          ? updateConversationPreview(state.publicConversation, nextMessages)
          : state.publicConversation;

      const nextPrivateConversations = state.privateConversations.map((conversation) =>
        conversation.id === conversationId ? updateConversationPreview(conversation, nextMessages) : conversation
      );

      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [conversationId]: nextMessages,
        },
        publicConversation: nextPublicConversation,
        privateConversations: nextPrivateConversations,
      };
    }),

  addPrivateConversation: (conversation) =>
    set((state) => ({
      privateConversations: [conversation, ...state.privateConversations.filter((item) => item.id !== conversation.id)],
      activeConversationId: conversation.id,
      activeScope: 'private',
      messagesByConversation: {
        ...state.messagesByConversation,
        [conversation.id]: state.messagesByConversation[conversation.id] || [],
      },
    })),

  removePrivateConversation: (conversationId) =>
    set((state) => {
      const nextPrivateConversations = state.privateConversations.filter((conversation) => conversation.id !== conversationId);
      const nextMessagesByConversation = { ...state.messagesByConversation };
      delete nextMessagesByConversation[conversationId];

      const nextActiveConversationId =
        state.activeConversationId === conversationId
          ? (state.publicConversation?.id || 'public-lobby')
          : state.activeConversationId;
      const nextActiveScope =
        state.activeConversationId === conversationId
          ? 'public'
          : state.activeScope;

      return {
        privateConversations: nextPrivateConversations,
        messagesByConversation: nextMessagesByConversation,
        activeConversationId: nextActiveConversationId,
        activeScope: nextActiveScope,
        isAiTyping: state.activeConversationId === conversationId ? false : state.isAiTyping,
      };
    }),

  clearPrivateConversationState: () =>
    set((state) => ({
      privateConversations: [],
      messagesByConversation: Object.fromEntries(
        Object.entries(state.messagesByConversation).filter(([conversationId]) => conversationId === state.publicConversation?.id)
      ),
      activeConversationId: state.publicConversation?.id || 'public-lobby',
      activeScope: 'public',
      isAiTyping: false,
    })),

  selectConversation: (conversationId, scope) =>
    set({
      activeConversationId: conversationId,
      activeScope: scope,
      isAiTyping: false,
    }),

  addMessage: (message) =>
    set((state) => {
      const existingMessages = state.messagesByConversation[message.conversationId] || [];
      if (existingMessages.find((item) => item.id === message.id)) {
        return state;
      }

      const optimisticIndex =
        message.clientRequestId
          ? existingMessages.findIndex((item) =>
              item.clientRequestId === message.clientRequestId &&
              item.senderType === message.senderType
            )
          : -1;
      const nextMessages =
        optimisticIndex >= 0
          ? existingMessages.map((item, index) =>
              index === optimisticIndex
                ? { ...message, isPending: false }
                : item
            )
          : [...existingMessages, message];
      const nextMessagesByConversation = {
        ...state.messagesByConversation,
        [message.conversationId]: nextMessages,
      };

      const nextPublicConversation =
        state.publicConversation?.id === message.conversationId
          ? updateConversationPreview(state.publicConversation, nextMessages)
          : state.publicConversation;

      const nextPrivateConversations = state.privateConversations
        .map((conversation) =>
          conversation.id === message.conversationId ? updateConversationPreview(conversation, nextMessages) : conversation
        )
        .sort((left, right) => right.timestamp - left.timestamp);

      return {
        messagesByConversation: nextMessagesByConversation,
        publicConversation: nextPublicConversation,
        privateConversations: nextPrivateConversations,
      };
    }),

  updateMessage: (conversationId, id, content, isStreaming) =>
    set((state) => {
      const existingMessages = state.messagesByConversation[conversationId] || [];
      const nextMessages = existingMessages.map((message) =>
        message.id === id ? { ...message, content, isStreaming } : message
      );

      const nextPublicConversation =
        state.publicConversation?.id === conversationId
          ? updateConversationPreview(state.publicConversation, nextMessages)
          : state.publicConversation;

      const nextPrivateConversations = state.privateConversations.map((conversation) =>
        conversation.id === conversationId ? updateConversationPreview(conversation, nextMessages) : conversation
      );

      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [conversationId]: nextMessages,
        },
        publicConversation: nextPublicConversation,
        privateConversations: nextPrivateConversations,
      };
    }),

  updateSenderProfile: (senderId, senderName, senderAvatar) =>
    set((state) => ({
      messagesByConversation: Object.fromEntries(
        Object.entries(state.messagesByConversation).map(([conversationId, messages]) => [
          conversationId,
          messages.map((message) =>
            message.senderId === senderId
              ? { ...message, senderName, ...(senderAvatar !== undefined ? { senderAvatar } : {}) }
              : message
          ),
        ])
      ),
    })),

  setMyId: (id) => set({ myId: id }),
  setMyName: (name) => set({ myName: name }),
  setMyAvatar: (avatar) => set({ myAvatar: avatar }),
  setInvisibleMode: (isInvisible) => set({ isInvisible }),
  setConnected: (c) => set({ isConnected: c }),
  setOnlineCount: (n) =>
    set((state) => ({
      onlineCount: n,
      publicConversation: state.publicConversation ? { ...state.publicConversation, onlineCount: n } : state.publicConversation,
    })),
  setOnlineUsers: (onlineUsers) => set({ onlineUsers }),
  setIsAiTyping: (isTyping) => set({ isAiTyping: isTyping }),
  setSidebarOpen: (isOpen) => set({ isSidebarOpen: isOpen }),
  toggleSidebar: () => set((state) => ({ isSidebarOpen: !state.isSidebarOpen })),
  setAuthLoading: () => set({ authStatus: 'loading' }),
  setAuthenticatedSession: ({ accessToken, userId, userEmail, displayName, avatarUrl, isInvisible }) =>
    set({
      authStatus: 'authenticated',
      accessToken,
      userEmail,
      isLoggedIn: true,
      myId: userId,
      myName: displayName,
      myAvatar: avatarUrl,
      isInvisible,
    }),
  setGuestIdentity: ({ userId, displayName, avatarUrl }) =>
    set({
      myId: userId,
      myName: displayName,
      myAvatar: avatarUrl || '',
      isInvisible: false,
      isLoggedIn: false,
    }),
  clearAuthenticatedSession: () =>
    set({
      authStatus: 'unauthenticated',
      accessToken: '',
      userEmail: '',
      isLoggedIn: false,
      myId: '',
      myName: '',
      myAvatar: '',
      isInvisible: false,
      isConnected: false,
      onlineCount: 0,
      onlineUsers: [],
      privateConversations: [],
      messagesByConversation: {},
      activeConversationId: 'public-lobby',
      activeScope: 'public',
      loginPromptReason: null,
    }),
  setAuthState: (isLoggedIn) => set({ isLoggedIn }),
  setGuestAiUsage: (guestAiUsage) => set({ guestAiUsage }),
  openLoginPrompt: (loginPromptReason) => set({ loginPromptReason }),
  closeLoginPrompt: () => set({ loginPromptReason: null }),
}));

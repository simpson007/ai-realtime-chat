import { create } from 'zustand';
import { Message } from '@shared/types/chat';

interface ChatState {
  messages: Message[];
  myId: string;
  myName: string;
  isConnected: boolean;
  onlineCount: number;
  addMessage: (message: Message) => void;
  setMessages: (messages: Message[]) => void;
  updateMessage: (id: string, content: string, isStreaming: boolean) => void;
  updateSenderProfile: (senderId: string, senderName: string) => void;
  setMyId: (id: string) => void;
  setMyName: (name: string) => void;
  setConnected: (c: boolean) => void;
  setOnlineCount: (n: number) => void;
  clearMessages: () => void;
}

export const useChatStore = create<ChatState>((set) => ({
  messages: [],
  myId: '',
  myName: '',
  isConnected: false,
  onlineCount: 0,
  addMessage: (message) =>
    set((state) => {
      if (state.messages.find((m) => m.id === message.id)) return state;
      return { messages: [...state.messages, message] };
    }),
  setMessages: (messages) => set({ messages }),
  updateMessage: (id, content, isStreaming) =>
    set((state) => ({
      messages: state.messages.map((m) =>
        m.id === id ? { ...m, content, isStreaming } : m
      ),
    })),
  updateSenderProfile: (senderId, senderName) =>
    set((state) => ({
      messages: state.messages.map((m) =>
        m.senderId === senderId ? { ...m, senderName } : m
      ),
    })),
  setMyId: (id) => set({ myId: id }),
  setMyName: (name) => set({ myName: name }),
  setConnected: (c) => set({ isConnected: c }),
  setOnlineCount: (n) => set({ onlineCount: n }),
  clearMessages: () => set({ messages: [] }),
}));

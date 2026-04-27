export interface Attachment {
  kind: 'image' | 'file';
  name: string;
  url?: string;
  dataUrl?: string;
  storagePath?: string;
  mimeType?: string;
  size: number;
}

export type ConversationScope = 'public' | 'private';

export interface Message {
  id: string;
  conversationId: string;
  conversationScope: ConversationScope;
  clientRequestId?: string;
  senderId?: string;
  senderType: 'user' | 'ai' | 'system';
  senderName: string;
  senderAvatar?: string;
  content: string;
  timestamp: number;
  isStreaming: boolean;
  isPending?: boolean;
  attachment?: Attachment;
}

export interface Conversation {
  id: string;
  title: string;
  scope: ConversationScope;
  lastMessage?: string;
  timestamp: number;
  messageCount?: number;
  readOnly?: boolean;
  description?: string;
  onlineCount?: number;
  isDefault?: boolean;
}

export interface OnlineUser {
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  isInvisible?: boolean;
}

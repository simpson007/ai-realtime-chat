export interface Attachment {
  kind: 'image' | 'file';
  name: string;
  dataUrl: string;
  size: number;
}

export interface Message {
  id: string;
  senderId?: string;
  senderType: 'user' | 'ai' | 'system';
  senderName: string;
  content: string;
  timestamp: number;
  isStreaming: boolean;
  attachment?: Attachment;
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { useChatStore } from '@/store/useChatStore';
import { Sidebar } from '@/components/Sidebar';
import { ChatArea } from '@/components/ChatArea';
import { GuestPromptModal } from '@/components/GuestPromptModal';
import { fetchConversationList } from '@/lib/backend';

export default function Home() {
  const [isMounted, setIsMounted] = useState(false);
  const [hasResolvedAuth, setHasResolvedAuth] = useState(false);
  const authStatus = useChatStore((state) => state.authStatus);
  const myId = useChatStore((state) => state.myId);
  const hydrateConversationOverview = useChatStore((state) => state.hydrateConversationOverview);
  const setConversationMessages = useChatStore((state) => state.setConversationMessages);
  const loadedKeyRef = useRef('');

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useEffect(() => {
    if (authStatus !== 'loading') {
      setHasResolvedAuth(true);
    }
  }, [authStatus]);

  useEffect(() => {
    if (authStatus === 'loading') return;

    const loadKey = authStatus === 'authenticated' ? `auth:${myId}` : 'guest';
    if (loadedKeyRef.current === loadKey) return;

    let cancelled = false;

    async function loadConversationOverview() {
      try {
        loadedKeyRef.current = loadKey;
        const data = await fetchConversationList();
        if (cancelled) return;
        hydrateConversationOverview(data.publicConversation, data.privateConversations);
        setConversationMessages(data.publicConversation.id, data.publicMessages);
      } catch (error) {
        if (loadedKeyRef.current === loadKey) {
          loadedKeyRef.current = '';
        }
        console.error('Failed to load conversation overview:', error);
      }
    }

    loadConversationOverview();

    return () => {
      cancelled = true;
    };
  }, [authStatus, hydrateConversationOverview, myId, setConversationMessages]);

  if (!isMounted || (!hasResolvedAuth && authStatus === 'loading')) return null;

  return (
    <main className="flex h-dvh w-full bg-[#F3F4F6] overflow-hidden lg:h-screen">
      <div className="flex h-full w-full bg-white shadow-2xl overflow-hidden relative">
        <Sidebar />
        <ChatArea />
      </div>
      <GuestPromptModal />

      {/* Global Background Decorations (Desktop Only) */}
      <div className="hidden lg:block fixed top-[-10%] right-[-5%] w-[500px] h-[500px] bg-primary/5 rounded-full blur-[120px] pointer-events-none -z-10" />
      <div className="hidden lg:block fixed bottom-[-10%] left-[-5%] w-[600px] h-[600px] bg-primary/10 rounded-full blur-[150px] pointer-events-none -z-10" />
    </main>
  );
}

'use client';

import { useEffect } from 'react';
import { fetchCurrentUser } from '@/lib/backend';
import { getGuestAiUsage, getGuestProfile, setLoggedInState } from '@/lib/guestAccess';
import { getSupabaseBrowserClient } from '@/lib/supabase';
import { useChatStore } from '@/store/useChatStore';

export function AuthBootstrap() {
  const setAuthLoading = useChatStore((state) => state.setAuthLoading);
  const setAuthenticatedSession = useChatStore((state) => state.setAuthenticatedSession);
  const setGuestIdentity = useChatStore((state) => state.setGuestIdentity);
  const setGuestAiUsage = useChatStore((state) => state.setGuestAiUsage);
  const clearAuthenticatedSession = useChatStore((state) => state.clearAuthenticatedSession);

  useEffect(() => {
    let active = true;
    const supabase = getSupabaseBrowserClient();

    const syncSession = async () => {
      setAuthLoading();

      const { data } = await supabase.auth.getSession();
      const session = data.session;
      if (!active) return;

      if (!session?.access_token) {
        const guest = getGuestProfile();
        setLoggedInState(false);
        setGuestAiUsage(getGuestAiUsage());
        clearAuthenticatedSession();
        setGuestIdentity({
          userId: guest.id,
          displayName: guest.name,
          avatarUrl: guest.avatar,
        });
        return;
      }

      try {
        const currentUser = await fetchCurrentUser(session.access_token);
        if (!active) return;

        setLoggedInState(true);
        setGuestAiUsage(getGuestAiUsage());
        setAuthenticatedSession({
          accessToken: session.access_token,
          userId: currentUser.user.id,
          userEmail: currentUser.user.email,
          displayName: currentUser.profile.displayName,
          avatarUrl: currentUser.profile.avatarUrl,
          isInvisible: currentUser.profile.isInvisible,
        });
      } catch (error) {
        console.error('Failed to bootstrap auth session:', error);
        setLoggedInState(false);
        clearAuthenticatedSession();
        const guest = getGuestProfile();
        setGuestIdentity({
          userId: guest.id,
          displayName: guest.name,
          avatarUrl: guest.avatar,
        });
      }
    };

    void syncSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      void syncSession();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [clearAuthenticatedSession, setAuthLoading, setAuthenticatedSession, setGuestAiUsage, setGuestIdentity]);

  return null;
}

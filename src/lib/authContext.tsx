import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  onIdTokenChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleAuthProvider } from './firebase';
import { REQUIRE_LOGIN } from './authConfig';
import type { StaffUser } from '../types/crm';

const OPEN_ACCESS_STAFF_USER: StaffUser = {
  uid: 'open_access_staff',
  email: 'workspace@crm.local',
  displayName: 'CRM Workspace',
  role: 'admin',
};

interface AuthContextValue {
  firebaseUser: User | null;
  staffUser: StaffUser | null;
  idToken: string | null;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  getFreshToken: () => Promise<string | null>;
  apiFetch: <T = unknown>(url: string, init?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [staffUser, setStaffUser] = useState<StaffUser | null>(
    REQUIRE_LOGIN ? null : OPEN_ACCESS_STAFF_USER
  );
  const [idToken, setIdToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(REQUIRE_LOGIN);
  const [authError, setAuthError] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!REQUIRE_LOGIN) {
      let active = true;
      fetch('/api/me')
        .then((resp) => (resp.ok ? (resp.json() as Promise<{ user: StaffUser }>) : null))
        .then((data) => {
          if (active && data?.user) {
            setStaffUser(data.user);
          }
        })
        .catch(() => {
          // Keep default OPEN_ACCESS_STAFF_USER
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    const unsub = onIdTokenChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        tokenRef.current = null;
        setIdToken(null);
        setStaffUser(null);
        setLoading(false);
        return;
      }

      try {
        const freshToken = await user.getIdToken();
        tokenRef.current = freshToken;
        setIdToken(freshToken);

        const resp = await fetch('/api/me', {
          headers: { Authorization: `Bearer ${freshToken}` },
        });
        if (!resp.ok) {
          throw new Error('Failed to load staff profile');
        }
        const data = (await resp.json()) as { user: StaffUser };
        setStaffUser(data.user);
        setAuthError(null);
      } catch (err) {
        setAuthError(
          err instanceof Error ? err.message : 'Unable to verify staff session.'
        );
      } finally {
        setLoading(false);
      }
    });

    return () => unsub();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.'
      );
    }
  }, []);

  const logout = useCallback(async () => {
    if (!REQUIRE_LOGIN) {
      return;
    }
    tokenRef.current = null;
    setIdToken(null);
    setStaffUser(null);
    await signOut(auth);
  }, []);

  const getFreshToken = useCallback(async (): Promise<string | null> => {
    if (auth.currentUser) {
      const fresh = await auth.currentUser.getIdToken();
      tokenRef.current = fresh;
      setIdToken(fresh);
      return fresh;
    }
    return tokenRef.current;
  }, []);

  const apiFetch = useCallback(
    async <T = unknown,>(url: string, init: RequestInit = {}): Promise<T> => {
      const activeToken = await getFreshToken();

      const headers = new Headers(init.headers || {});
      if (activeToken) {
        headers.set('Authorization', `Bearer ${activeToken}`);
      }
      if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      const resp = await fetch(url, { ...init, headers });
      const text = await resp.text();
      let payload: Record<string, unknown> = {};
      const trimmedText = text.trim();
      const looksLikeHtml =
        trimmedText.startsWith('<!DOCTYPE') ||
        trimmedText.startsWith('<!doctype') ||
        trimmedText.startsWith('<html');
      try {
        payload = trimmedText && !looksLikeHtml ? (JSON.parse(trimmedText) as Record<string, unknown>) : {};
      } catch {
        payload = {
          error: resp.status >= 500
            ? `Server temporarily unavailable (${resp.status})`
            : trimmedText || 'Unexpected response format',
        };
      }
      if (looksLikeHtml && !resp.ok) {
        payload = { error: `Server temporarily unavailable (${resp.status})` };
      }

      if (!resp.ok) {
        throw new Error(
          typeof payload.error === 'string' && payload.error.trim()
            ? payload.error
            : `Request failed (${resp.status})`
        );
      }
      return payload as T;
    },
    [getFreshToken]
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        staffUser,
        idToken,
        loading,
        authError,
        signInWithGoogle,
        logout,
        getFreshToken,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

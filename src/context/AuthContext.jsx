import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

const AuthContext = createContext();

const TOKEN_KEY = 'dmh_auth_token';
const USER_KEY = 'dmh_auth_user';

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const stored = localStorage.getItem(USER_KEY);
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const [token, setToken] = useState(() => {
    return localStorage.getItem(TOKEN_KEY) || null;
  });

  const [isAuthenticated, setIsAuthenticated] = useState(!!token);
  const [isLoading, setIsLoading] = useState(true);

  const clearSession = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setToken(null);
    setCurrentUser(null);
    setIsAuthenticated(false);
  }, []);

  // Global fetch interceptor to attach bearer token to all /api/ requests
  useEffect(() => {
    const originalFetch = window.fetch;
    window.fetch = async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input?.url;
      const activeToken = localStorage.getItem(TOKEN_KEY);
      if (url && url.startsWith('/api/') && activeToken && !url.startsWith('/api/auth/login')) {
        init = init || {};
        init.headers = init.headers || {};
        if (init.headers instanceof Headers) {
          if (!init.headers.has('Authorization')) {
            init.headers.set('Authorization', `Bearer ${activeToken}`);
          }
        } else if (Array.isArray(init.headers)) {
          if (!init.headers.some(([k]) => k.toLowerCase() === 'authorization')) {
            init.headers.push(['Authorization', `Bearer ${activeToken}`]);
          }
        } else {
          if (!init.headers['Authorization'] && !init.headers['authorization']) {
            init.headers['Authorization'] = `Bearer ${activeToken}`;
          }
        }
      }
      const response = await originalFetch(input, init);
      if (response.status === 401 && url?.startsWith('/api/') && url !== '/api/auth/login' && activeToken) {
        const problem = await response.clone().json().catch(() => null);
        if (problem?.code === 'INVALID_TOKEN' && activeToken === localStorage.getItem(TOKEN_KEY)
          && new Headers(init.headers).get('Authorization') === 'Bearer ' + activeToken) clearSession();
      }
      return response;
    };

    return () => {
      window.fetch = originalFetch;
    };
  }, [clearSession]);

  // Validate token with backend on mount
  useEffect(() => {
    const verifySession = async () => {

      const savedToken = localStorage.getItem(TOKEN_KEY);
      if (!savedToken) {
        setIsLoading(false);
        setIsAuthenticated(false);
        setCurrentUser(null);
        return;
      }

      try {
        const res = await fetch('/api/auth/me', {
          headers: { Authorization: `Bearer ${savedToken}` }
        });

        if (res.ok) {
          const data = await res.json();
          if (data.success && data.user) {
            setCurrentUser(data.user);
            setIsAuthenticated(true);
            localStorage.setItem(USER_KEY, JSON.stringify(data.user));
          } else {
            throw new Error('Invalid user payload');
          }
        } else {
          // Token expired or invalid
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          setCurrentUser(null);
          setToken(null);
          setIsAuthenticated(false);
        }
      } catch (e) {
        console.warn('Session verification note:', e.message);
        setCurrentUser(null);
        setIsAuthenticated(false);
      } finally {
        setIsLoading(false);
      }
    };

    verifySession();
  }, []);

  const submitCredentials = useCallback(async (url, credentials) => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials)
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        return {
          success: false,
          code: data.code,
          error: data.error || 'Authentication failed. Please check your sign-in details.'
        };
      }
      if (data.passwordSetupRequired) return { success: true, passwordSetupRequired: true };

      localStorage.setItem(TOKEN_KEY, data.token);
      localStorage.setItem(USER_KEY, JSON.stringify(data.user));
      setToken(data.token);
      setCurrentUser(data.user);
      setIsAuthenticated(true);

      return { success: true, user: data.user };
    } catch (err) {
      return { success: false, error: 'Network error connecting to auth service: ' + err.message };
    }
  }, []);

  const login = useCallback(({ identifier, password, newPassword }) =>
    submitCredentials('/api/auth/login', {
      employeeId: identifier.trim(),
      password: (password || '').trim(),
      newPassword
    }), [submitCredentials]);

  const changePassword = useCallback((currentPassword, newPassword) =>
    submitCredentials('/api/auth/password', { currentPassword, newPassword }), [submitCredentials]);

  const logout = useCallback(async () => {
    const activeToken = localStorage.getItem(TOKEN_KEY);
    if (activeToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${activeToken}` }
        });
      } catch (e) {
        // Continue client logout even if network fails
      }
    }

    clearSession();
  }, [clearSession]);

  const hasPermission = useCallback((action) => {
    if (!currentUser) return false;
    const perms = Array.isArray(currentUser.permissions) ? currentUser.permissions : [];
    return perms.includes(action);
  }, [currentUser]);

  const isAdmin = hasPermission('config');

  const authHeaders = useCallback(() => {
    const activeToken = token || localStorage.getItem(TOKEN_KEY);
    return activeToken ? { Authorization: `Bearer ${activeToken}` } : {};
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        token,
        isAuthenticated,
        isLoading,
        isAdmin,
        login,
        changePassword,
        logout,
        hasPermission,
        authHeaders
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}

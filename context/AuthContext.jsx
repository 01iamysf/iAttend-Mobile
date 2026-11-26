import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { jwtDecode } from 'jwt-decode';
import api from '../services/api';

const MAX_SESSION_MS = 24 * 60 * 60 * 1000; // 24 hours

const getTokenRemainingMs = (rawToken) => {
  if (!rawToken) return 0;
  try {
    const decoded = jwtDecode(rawToken);
    const now = Date.now();
    const expMs = decoded?.exp ? decoded.exp * 1000 : 0;
    const maxAgeExpiryMs = decoded?.iat ? decoded.iat * 1000 + MAX_SESSION_MS : expMs;
    const effectiveExpiryMs = expMs ? Math.min(expMs, maxAgeExpiryMs) : maxAgeExpiryMs;
    return Math.max(0, effectiveExpiryMs - now);
  } catch {
    return 0;
  }
};

const isTokenValid = (rawToken) => getTokenRemainingMs(rawToken) > 0;

const AuthContext = createContext({});

export const useAuth = () => useContext(AuthContext);

// Helper function to handle cross-platform storage
const setTokenStorage = async (token) => {
  if (Platform.OS === 'web') {
    localStorage.setItem('token', token);
  } else {
    await SecureStore.setItemAsync('token', token);
  }
};

const getTokenStorage = async () => {
  if (Platform.OS === 'web') {
    return localStorage.getItem('token');
  } else {
    return await SecureStore.getItemAsync('token');
  }
};

const deleteTokenStorage = async () => {
  if (Platform.OS === 'web') {
    localStorage.removeItem('token');
  } else {
    await SecureStore.deleteItemAsync('token');
  }
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);

  // Restore token and fetch user on app startup
  useEffect(() => {
    const restoreSession = async () => {
      try {
        const storedToken = await getTokenStorage();
        if (storedToken) {
          if (!isTokenValid(storedToken)) {
            await deleteTokenStorage();
          } else {
            setToken(storedToken);
            // Instead of manually setting axios defaults here, the interceptor handles it.
            await fetchUserProfile();
          }
        }
      } catch (error) {
        console.error('Failed to restore session:', error);
      } finally {
        setLoading(false);
      }
    };

    restoreSession();
  }, []);

  const fetchUserProfile = async () => {
    try {
      const { data } = await api.get('/auth/profile');
      setUser(data);
    } catch (error) {
      console.error('Failed to fetch user profile:', error);
      await logout();
    }
  };

  const login = async (email, password) => {
    try {
      const { data } = await api.post('/auth/login', { email, password });
      
      await setTokenStorage(data.token);
      setToken(data.token);
      setUser(data);
      
      return { success: true, role: data.role };
    } catch (error) {
      return { 
        success: false, 
        message: error.response?.data?.message || 'Login failed. Please try again.' 
      };
    }
  };

  const clearSession = useCallback(async () => {
    await deleteTokenStorage();
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    const interceptor = api.interceptors.response.use(
      (response) => response,
      async (error) => {
        const url = error.config?.url || '';
        if (error.response?.status === 401 && !url.includes('/auth/login')) {
          await clearSession();
        }
        return Promise.reject(error);
      }
    );
    return () => api.interceptors.response.eject(interceptor);
  }, [clearSession]);

  useEffect(() => {
    if (!token) return;
    const remainingMs = getTokenRemainingMs(token);
    if (remainingMs <= 0) {
      clearSession();
      return;
    }
    const timer = setTimeout(() => {
      clearSession();
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [token, clearSession]);

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch (err) {
      console.error('Error during backend logout', err);
    } finally {
      await clearSession();
    }
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout, fetchUserProfile }}>
      {children}
    </AuthContext.Provider>
  );
};

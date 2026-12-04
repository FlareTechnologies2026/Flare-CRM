import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';

const AuthContext = createContext(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    checkAuth();
  }, []);

  const checkAuth = async () => {
    const token = localStorage.getItem('token');
    if (token) {
      try {
        api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
        const response = await api.get('/auth/me');
        setUser(response.data.data);
      } catch (error) {
        localStorage.removeItem('token');
        delete api.defaults.headers.common['Authorization'];
      }
    }
    setLoading(false);
  };

  const login = async (email, password) => {
    const response = await api.post('/auth/login', { email, password });
    const { token } = response.data;
    localStorage.setItem('token', token);
    api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    // sendTokenResponse now returns the full user (see authController.js), but
    // fetch /auth/me explicitly rather than depending on that shape staying
    // exactly in sync — this is the same call checkAuth() already makes on
    // app load, so it's a known-good source of truth either way.
    const meResponse = await api.get('/auth/me');
    setUser(meResponse.data.data);
    return meResponse.data.data;
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch (error) {
      // Ignore logout errors
    }
    localStorage.removeItem('token');
    delete api.defaults.headers.common['Authorization'];
    setUser(null);
  };

  const updateProfile = async (data) => {
    const response = await api.put('/auth/updatedetails', data);
    setUser(response.data.data);
    return response.data.data;
  };

  const updatePassword = async (currentPassword, newPassword) => {
    await api.put('/auth/updatepassword', { currentPassword, newPassword });
  };

  // The signed-in person's own email preferences, e.g. { kpiReminderEmails: false }
  const updatePreferences = async (prefs) => {
    const response = await api.put('/auth/preferences', prefs);
    setUser(response.data.data);
    return response.data.data;
  };

  const value = {
    user,
    loading,
    login,
    logout,
    updateProfile,
    updatePassword,
    updatePreferences,
    isSuperAdmin: user?.role === 'superadmin',
    isAdmin: user?.role === 'superadmin' || user?.role === 'admin',
    isIntern: user?.role === 'intern',
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

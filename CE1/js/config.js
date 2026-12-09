'use strict';

(function (global) {
  const DEFAULT_API_BASE = 'http://localhost:8000/api';
  const STORAGE_KEYS = {
    token: 'ce1_token',
    user: 'ce1_user',
    apiBase: 'ce1_api_base',
  };

  function getApiBaseUrl() {
    try {
      const custom = (localStorage.getItem(STORAGE_KEYS.apiBase) || '').trim();
      return (custom || DEFAULT_API_BASE).replace(/\/+$/, '');
    } catch (_) {
      return DEFAULT_API_BASE;
    }
  }

  function setApiBaseUrl(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    try {
      if (!clean) {
        localStorage.removeItem(STORAGE_KEYS.apiBase);
      } else {
        localStorage.setItem(STORAGE_KEYS.apiBase, clean);
      }
    } catch (_) {}
    return getApiBaseUrl();
  }

  function getToken() {
    try {
      return localStorage.getItem(STORAGE_KEYS.token) || '';
    } catch (_) {
      return '';
    }
  }

  function getUser() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.user);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveAuth(token, user) {
    try {
      if (token) localStorage.setItem(STORAGE_KEYS.token, token);
      if (user) localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(user));
    } catch (_) {}
  }

  function clearAuth() {
    try {
      localStorage.removeItem(STORAGE_KEYS.token);
      localStorage.removeItem(STORAGE_KEYS.user);
    } catch (_) {}
  }

  global.CE1Config = {
    DEFAULT_API_BASE,
    STORAGE_KEYS,
    getApiBaseUrl,
    setApiBaseUrl,
    getToken,
    getUser,
    saveAuth,
    clearAuth,
  };
})(window);

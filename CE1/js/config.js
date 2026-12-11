'use strict';

/**
 * CE1 Client Configuration & Session Storage Helpers.
 * Exposes `window.CE1Config` for configuring the CE2 API base URL and persisting JWT auth state.
 */
(function (global) {
  /** Fallback CE2 REST API base URL when no custom endpoint is stored in localStorage. */
  const DEFAULT_API_BASE = 'http://localhost:8000/api';
  const STORAGE_KEYS = {
    token: 'ce1_token',
    user: 'ce1_user',
    apiBase: 'ce1_api_base',
  };

  /**
   * Returns the active CE2 API base URL without trailing slashes.
   * Falls back to `DEFAULT_API_BASE` if unset or if storage access is restricted.
   * @returns {string}
   */
  function getApiBaseUrl() {
    try {
      const custom = (localStorage.getItem(STORAGE_KEYS.apiBase) || '').trim();
      return (custom || DEFAULT_API_BASE).replace(/\/+$/, '');
    } catch (_) {
      return DEFAULT_API_BASE;
    }
  }

  /**
   * Persists a custom CE2 API base URL (or clears it when empty to restore default).
   * @param {string} url - Candidate backend URL (trailing slashes are stripped).
   * @returns {string} Effective API base URL after saving.
   */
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

  /**
   * Reads the persisted Bearer JWT token from localStorage.
   * @returns {string} Stored token or empty string when unauthenticated.
   */
  function getToken() {
    try {
      return localStorage.getItem(STORAGE_KEYS.token) || '';
    } catch (_) {
      return '';
    }
  }

  /**
   * Parses and returns the cached student profile object, or null if absent/corrupt.
   * @returns {Object|null}
   */
  function getUser() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.user);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * Stores the authenticated JWT token and/or user profile in localStorage.
   * @param {string} [token] - JWT session token.
   * @param {Object} [user] - Authenticated user object.
   */
  function saveAuth(token, user) {
    try {
      if (token) localStorage.setItem(STORAGE_KEYS.token, token);
      if (user) localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(user));
    } catch (_) {}
  }

  /** Clears both the JWT token and cached user profile on sign-out or expiry. */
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

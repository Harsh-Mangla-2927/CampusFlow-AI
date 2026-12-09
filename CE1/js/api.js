'use strict';

(function (global) {
  const cfg = global.CE1Config;

  async function request(endpoint, options = {}) {
    const baseUrl = cfg.getApiBaseUrl();
    const token = cfg.getToken();

    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    };

    let response;
    try {
      response = await fetch(`${baseUrl}${endpoint}`, {
        ...options,
        headers,
      });
    } catch (_) {
      throw new Error(`Unable to reach backend API at ${baseUrl}. Ensure CE2 server is running.`);
    }

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 && token && !endpoint.startsWith('/auth/')) {
        cfg.clearAuth();
        global.location.href = 'login.html?expired=1';
      }
      const err = new Error((data && data.message) || `Request failed (${response.status})`);
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  }

  global.CE1Api = {
    health: () => request('/health'),
    auth: {
      register: (payload) => request('/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
      login: (payload) => request('/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
      verifyOtp: (payload) => request('/auth/verify-otp', { method: 'POST', body: JSON.stringify(payload) }),
      resendOtp: (payload) => request('/auth/resend-otp', { method: 'POST', body: JSON.stringify(payload) }),
      getMe: () => request('/auth/me'),
      updateProfile: (payload) => request('/auth/profile', { method: 'PUT', body: JSON.stringify(payload) }),
      changePassword: (payload) => request('/auth/password', { method: 'PUT', body: JSON.stringify(payload) }),
    },
    dashboard: () => request('/dashboard'),
    intelligence: {
      risks: () => request('/risks'),
      conflicts: () => request('/conflicts'),
      recommendations: () => request('/recommendations'),
      analytics: () => request('/analytics'),
    },
    subjects: {
      list: () => request('/subjects'),
      create: (payload) => request('/subjects', { method: 'POST', body: JSON.stringify(payload) }),
      update: (id, payload) => request(`/subjects/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
      remove: (id) => request(`/subjects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    tasks: {
      list: (status = '') => request(`/tasks${status ? `?status=${encodeURIComponent(status)}` : ''}`),
      create: (payload) => request('/tasks', { method: 'POST', body: JSON.stringify(payload) }),
      update: (id, payload) => request(`/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
      remove: (id) => request(`/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    attendance: {
      summary: (threshold = 75) => request(`/attendance/summary?threshold=${threshold}`),
      mark: (payload) => request('/attendance/mark', { method: 'POST', body: JSON.stringify(payload) }),
      calculator: (payload) => request('/attendance/calculator', { method: 'POST', body: JSON.stringify(payload) }),
    },
    exams: {
      list: () => request('/exams'),
      create: (payload) => request('/exams', { method: 'POST', body: JSON.stringify(payload) }),
      update: (id, payload) => request(`/exams/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
      remove: (id) => request(`/exams/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    studyPlans: {
      list: () => request('/study-plans'),
      create: (payload) => request('/study-plans', { method: 'POST', body: JSON.stringify(payload) }),
      toggleDay: (id, dayIndex) => request(`/study-plans/${encodeURIComponent(id)}/schedule/${dayIndex}`, { method: 'PUT' }),
      remove: (id) => request(`/study-plans/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
  };
})(window);

'use strict';

(function (global) {
  const NAV_ITEMS = [
    { id: 'dashboard', label: 'Dashboard', href: 'dashboard.html', section: 'Core' },
    { id: 'subjects', label: 'Subjects', href: 'subjects.html', section: 'Core' },
    { id: 'tasks', label: 'Tasks & Priority', href: 'tasks.html', section: 'Core' },
    { id: 'attendance', label: 'Attendance', href: 'attendance.html', section: 'Academic' },
    { id: 'exams', label: 'Exams & Planner', href: 'exams.html', section: 'Academic' },
    { id: 'profile', label: 'Profile & API', href: 'profile.html', section: 'Account' },
  ];

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(raw) {
    if (!raw) return '—';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatDateTime(raw) {
    if (!raw) return '—';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function getToastContainer() {
    let el = document.getElementById('ce1-toast-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ce1-toast-container';
      el.className = 'toast-container';
      document.body.appendChild(el);
    }
    return el;
  }

  function showToast(message, type = 'success') {
    const container = getToastContainer();
    const toast = document.createElement('div');
    toast.className = `toast toast-${type === 'error' ? 'error' : 'success'}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function requireAuth() {
    const token = global.CE1Config.getToken();
    if (!token) {
      global.location.href = 'login.html';
      return false;
    }
    return true;
  }

  function logout() {
    global.CE1Config.clearAuth();
    global.location.href = 'login.html';
  }

  function renderShell(activeId, pageTitle) {
    const user = global.CE1Config.getUser() || {};
    const sidebar = document.getElementById('ce1-sidebar');
    const topbar = document.getElementById('ce1-topbar');

    if (sidebar) {
      const sections = ['Core', 'Academic', 'Account'];
      const navHtml = sections
        .map((section) => {
          const links = NAV_ITEMS.filter((i) => i.section === section)
            .map(
              (item) => `
              <a class="nav-link${item.id === activeId ? ' active' : ''}" href="${item.href}">
                <span>${escapeHtml(item.label)}</span>
              </a>`
            )
            .join('');
          return `<div class="nav-section-label">${escapeHtml(section)}</div><div class="nav-list">${links}</div>`;
        })
        .join('');

      sidebar.innerHTML = `
        <div>
          <a class="brand" href="index.html">
            <span class="brand-mark">CF</span>
            <span class="brand-name">CampusFlow <span>CE1</span></span>
          </a>
          <nav aria-label="Primary navigation">${navHtml}</nav>
        </div>
        <div class="sidebar-footer">
          <div class="user-pill">
            <div class="user-pill-name">${escapeHtml(user.name || 'Student')}</div>
            <div class="user-pill-meta">${escapeHtml(user.email || 'Authenticated Session')}</div>
          </div>
          <button type="button" class="btn btn-sm" id="ce1-logout-btn">Sign Out</button>
        </div>
      `;

      const logoutBtn = document.getElementById('ce1-logout-btn');
      if (logoutBtn) logoutBtn.addEventListener('click', logout);
    }

    if (topbar) {
      topbar.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;">
          <button type="button" class="btn btn-sm mobile-menu-btn" id="ce1-menu-btn">Menu</button>
          <span class="topbar-title">CE1 Vanilla Web Client · ${escapeHtml(pageTitle)}</span>
        </div>
        <div class="mono" style="font-size:11px;color:var(--fg-faint);" id="ce1-api-pill">
          API: ${escapeHtml(global.CE1Config.getApiBaseUrl())}
        </div>
      `;
      const menuBtn = document.getElementById('ce1-menu-btn');
      if (menuBtn && sidebar) {
        menuBtn.addEventListener('click', () => sidebar.classList.toggle('open'));
      }
    }
  }

  global.CE1UI = {
    escapeHtml,
    formatDate,
    formatDateTime,
    showToast,
    requireAuth,
    logout,
    renderShell,
  };
})(window);

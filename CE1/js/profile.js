'use strict';

(function (global) {
  const api = global.CE1Api;
  const cfg = global.CE1Config;
  const ui = global.CE1UI;

  async function loadProfile() {
    try {
      const res = await api.auth.getMe();
      const user = res.data?.user;
      if (user) {
        cfg.saveAuth(cfg.getToken(), user);
        document.getElementById('prof-name').value = user.name || '';
        document.getElementById('prof-email').value = user.email || '';
        document.getElementById('prof-university').value = user.university || '';
        document.getElementById('prof-course').value = user.course || '';
        document.getElementById('prof-semester').value = String(user.semester || 1);
      }
    } catch (err) {
      ui.showToast(err.message || 'Failed to fetch profile.', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!ui.requireAuth()) return;
    ui.renderShell('profile', 'Profile & API');
    loadProfile();

    const apiInput = document.getElementById('ce1-api-base');
    if (apiInput) apiInput.value = cfg.getApiBaseUrl();

    const apiForm = document.getElementById('ce1-api-form');
    if (apiForm) {
      apiForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const updated = cfg.setApiBaseUrl(apiInput.value);
        ui.showToast(`API base set to ${updated}`);
        const pill = document.getElementById('ce1-api-pill');
        if (pill) pill.textContent = `API: ${updated}`;
      });
    }

    const profForm = document.getElementById('ce1-profile-form');
    if (profForm) {
      profForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api.auth.updateProfile({
            name: document.getElementById('prof-name').value.trim(),
            university: document.getElementById('prof-university').value.trim(),
            course: document.getElementById('prof-course').value.trim(),
            semester: Number(document.getElementById('prof-semester').value) || 1,
          });
          if (res.data?.user) {
            cfg.saveAuth(cfg.getToken(), res.data.user);
            ui.renderShell('profile', 'Profile & API');
          }
          ui.showToast('Profile updated.');
        } catch (err) {
          ui.showToast(err.message || 'Failed to update profile.', 'error');
        }
      });
    }
  });
})(window);

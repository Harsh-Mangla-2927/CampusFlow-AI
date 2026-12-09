'use strict';

(function (global) {
  const api = global.CE1Api;
  const cfg = global.CE1Config;
  const ui = global.CE1UI;

  let challengeToken = '';
  let cooldownTimer = null;

  function showBox(id, msg, type = 'error') {
    const box = document.getElementById(id);
    if (!box) return;
    if (!msg) {
      box.classList.add('hidden');
      box.textContent = '';
      return;
    }
    box.className = `alert alert-${type}`;
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  function startResendCooldown(seconds = 60) {
    const btn = document.getElementById('ce1-resend-btn');
    if (!btn) return;
    if (cooldownTimer) clearInterval(cooldownTimer);
    let remaining = Number(seconds) || 60;
    btn.disabled = true;
    btn.textContent = `Resend OTP (${remaining}s)`;
    cooldownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
        btn.disabled = false;
        btn.textContent = 'Resend OTP';
      } else {
        btn.textContent = `Resend OTP (${remaining}s)`;
      }
    }, 1000);
  }

  function switchToOtpStep(res) {
    challengeToken = res.challengeToken || '';
    const primaryForm = document.getElementById('ce1-auth-form');
    const otpSection = document.getElementById('ce1-otp-section');
    const maskedLabel = document.getElementById('ce1-otp-email');
    if (primaryForm) primaryForm.classList.add('hidden');
    if (otpSection) otpSection.classList.remove('hidden');
    if (maskedLabel) maskedLabel.textContent = res.maskedEmail || 'your university email';
    startResendCooldown(res.resendCooldownSeconds || 60);
  }

  function initLoginPage() {
    if (cfg.getToken()) {
      global.location.href = 'dashboard.html';
      return;
    }
    const params = new URLSearchParams(global.location.search);
    if (params.get('expired') === '1') {
      showBox('ce1-auth-alert', 'Your session expired. Please sign in again.', 'warning');
    }

    const form = document.getElementById('ce1-auth-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showBox('ce1-auth-alert', '');
      const btn = document.getElementById('ce1-submit-btn');
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;

      btn.disabled = true;
      btn.textContent = 'Signing in...';
      try {
        const res = await api.auth.login({ email, password });
        if (res.requireOtp && res.challengeToken) {
          switchToOtpStep(res);
          ui.showToast('OTP sent to your university email.');
        } else if (res.data && res.data.token) {
          cfg.saveAuth(res.data.token, res.data.user);
          global.location.href = 'dashboard.html';
        }
      } catch (err) {
        showBox('ce1-auth-alert', err.message || 'Sign-in failed.');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In with Email OTP';
      }
    });
  }

  function initRegisterPage() {
    if (cfg.getToken()) {
      global.location.href = 'dashboard.html';
      return;
    }
    const form = document.getElementById('ce1-auth-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showBox('ce1-auth-alert', '');
      const btn = document.getElementById('ce1-submit-btn');
      const payload = {
        name: document.getElementById('name').value.trim(),
        email: document.getElementById('email').value.trim(),
        university: document.getElementById('university').value.trim(),
        course: document.getElementById('course').value.trim(),
        semester: Number(document.getElementById('semester').value),
        password: document.getElementById('password').value,
        confirmPassword: document.getElementById('confirmPassword').value,
      };

      btn.disabled = true;
      btn.textContent = 'Creating account...';
      try {
        const res = await api.auth.register(payload);
        if (res.requireOtp && res.challengeToken) {
          switchToOtpStep(res);
          ui.showToast('Verification OTP sent.');
        }
      } catch (err) {
        showBox('ce1-auth-alert', err.message || 'Registration failed.');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Create Account & Send OTP';
      }
    });
  }

  function initOtpHandlers() {
    const otpForm = document.getElementById('ce1-otp-form');
    const resendBtn = document.getElementById('ce1-resend-btn');
    const backBtn = document.getElementById('ce1-otp-back-btn');

    if (otpForm) {
      otpForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        showBox('ce1-otp-alert', '');
        const otp = document.getElementById('otp-code').value.trim();
        const btn = document.getElementById('ce1-verify-btn');
        btn.disabled = true;
        btn.textContent = 'Verifying...';
        try {
          const res = await api.auth.verifyOtp({ challengeToken, otp });
          if (res.data && res.data.token && res.data.user) {
            cfg.saveAuth(res.data.token, res.data.user);
            global.location.href = 'dashboard.html';
          }
        } catch (err) {
          showBox('ce1-otp-alert', err.message || 'Invalid OTP.');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Verify OTP & Enter Workspace';
        }
      });
    }

    if (resendBtn) {
      resendBtn.addEventListener('click', async () => {
        showBox('ce1-otp-alert', '');
        resendBtn.disabled = true;
        try {
          const res = await api.auth.resendOtp({ challengeToken });
          if (res.challengeToken) challengeToken = res.challengeToken;
          startResendCooldown(res.resendCooldownSeconds || 60);
          showBox('ce1-otp-alert', res.message || 'A fresh OTP was sent.', 'success');
        } catch (err) {
          showBox('ce1-otp-alert', err.message || 'Could not resend OTP.');
          resendBtn.disabled = false;
        }
      });
    }

    if (backBtn) {
      backBtn.addEventListener('click', () => {
        const primaryForm = document.getElementById('ce1-auth-form');
        const otpSection = document.getElementById('ce1-otp-section');
        if (otpSection) otpSection.classList.add('hidden');
        if (primaryForm) primaryForm.classList.remove('hidden');
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const mode = document.body.dataset.authMode;
    if (mode === 'login') initLoginPage();
    if (mode === 'register') initRegisterPage();
    initOtpHandlers();
  });
})(window);

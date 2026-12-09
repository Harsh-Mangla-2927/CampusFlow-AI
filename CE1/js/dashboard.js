'use strict';

(function (global) {
  const api = global.CE1Api;
  const ui = global.CE1UI;

  async function loadDashboard() {
    const statusEl = document.getElementById('ce1-dash-status');
    try {
      const res = await api.dashboard();
      const d = res.data || {};
      const summary = d.summary || {};

      document.getElementById('m-health').textContent =
        d.academicHealth !== undefined && d.academicHealth !== null ? `${d.academicHealth}%` : '—';
      document.getElementById('m-attendance').textContent =
        d.overallAttendance !== null && d.overallAttendance !== undefined ? `${d.overallAttendance}%` : 'N/A';
      document.getElementById('m-tasks').textContent = String(summary.pendingTasks ?? 0);
      document.getElementById('m-exams').textContent = String(summary.upcomingExams ?? 0);
      document.getElementById('m-subjects-sub').textContent = `${summary.totalSubjects ?? 0} active subjects`;
      document.getElementById('m-briefing').textContent = d.briefing || 'Academic intelligence overview ready.';

      // Conflicts banner
      const conflictBox = document.getElementById('ce1-conflict-box');
      if (d.conflicts && d.conflicts.hasConflict) {
        conflictBox.innerHTML = `
          <div class="alert alert-error">
            <strong>48h Workload Conflict (${ui.escapeHtml(d.conflicts.severity || 'HIGH')}):</strong>
            ${ui.escapeHtml(d.conflicts.explanation || 'Multiple deadlines overlap within 48 hours.')}
          </div>`;
      } else {
        conflictBox.innerHTML = '';
      }

      // Priority tasks queue
      const focusEl = document.getElementById('ce1-focus-list');
      const focus = Array.isArray(d.todaysFocus) ? d.todaysFocus : [];
      if (focus.length === 0) {
        focusEl.innerHTML = '<div class="muted">No pending tasks right now. Add tasks from the Tasks page.</div>';
      } else {
        focusEl.innerHTML = focus
          .map((t) => {
            const lvl = (t.priorityLevel || 'MEDIUM').toLowerCase();
            return `
              <div class="list-item">
                <div>
                  <div style="font-weight:600;">${ui.escapeHtml(t.title)}</div>
                  <div class="muted" style="font-size:12px;">
                    ${ui.escapeHtml(t.subject?.name || 'General')} · Due ${ui.formatDate(t.deadline)} · ${t.estimatedHours || 0}h
                  </div>
                  ${t.priorityExplanation ? `<div class="muted" style="font-size:12px;margin-top:4px;">${ui.escapeHtml(t.priorityExplanation)}</div>` : ''}
                </div>
                <span class="badge badge-${lvl}">${ui.escapeHtml(t.priorityLevel || 'MEDIUM')} (${t.priorityScore ?? 0})</span>
              </div>`;
          })
          .join('');
      }

      // Subject attendance snapshot
      const subjEl = document.getElementById('ce1-subjects-list');
      const subjects = Array.isArray(d.subjectsSummary) ? d.subjectsSummary : [];
      if (subjects.length === 0) {
        subjEl.innerHTML = '<div class="muted">No subjects added yet. Visit Subjects to enroll courses.</div>';
      } else {
        subjEl.innerHTML = subjects
          .map((s) => {
            const pct = s.totalClasses > 0 ? `${s.attendancePct}%` : 'No logs';
            const badgeClass =
              s.totalClasses === 0 ? '' : s.attendancePct >= (s.attendanceThreshold || 75) ? 'badge-safe' : 'badge-danger';
            return `
              <div class="list-item">
                <div>
                  <div style="font-weight:600;">${ui.escapeHtml(s.name)} <span class="mono muted" style="font-size:11px;">(${ui.escapeHtml(s.code)})</span></div>
                  <div class="muted" style="font-size:12px;">${ui.escapeHtml(s.recoveryGuidance || '')}</div>
                </div>
                <span class="badge ${badgeClass}">${ui.escapeHtml(pct)}</span>
              </div>`;
          })
          .join('');
      }

      if (statusEl) statusEl.classList.add('hidden');
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'alert alert-error';
        statusEl.textContent = err.message || 'Failed to load dashboard data.';
        statusEl.classList.remove('hidden');
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!ui.requireAuth()) return;
    ui.renderShell('dashboard', 'Dashboard');
    const refreshBtn = document.getElementById('ce1-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', loadDashboard);
    loadDashboard();
  });
})(window);

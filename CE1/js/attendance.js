'use strict';

(function (global) {
  const api = global.CE1Api;
  const ui = global.CE1UI;

  async function loadAttendance() {
    const tbody = document.getElementById('ce1-att-tbody');
    const overallEl = document.getElementById('ce1-att-overall');
    const markSel = document.getElementById('att-subject');
    try {
      const res = await api.attendance.summary(75);
      const data = res.data || {};
      const subjects = data.subjects || [];
      if (overallEl) {
        overallEl.textContent =
          data.overallPercentage !== null && data.overallPercentage !== undefined
            ? `${data.overallPercentage}% (${data.totalAttended || 0}/${data.totalConducted || 0} classes)`
            : 'No class records logged yet';
      }

      if (markSel) {
        markSel.innerHTML = subjects
          .map((s) => `<option value="${ui.escapeHtml(s._id || s.id)}">${ui.escapeHtml(s.code)} — ${ui.escapeHtml(s.name)}</option>`)
          .join('');
      }

      if (subjects.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted">No subjects available. Create subjects first.</td></tr>';
        return;
      }

      tbody.innerHTML = subjects
        .map((s) => {
          const conducted = s.conducted ?? s.totalClasses ?? 0;
          const attended = s.attended ?? s.attendedClasses ?? 0;
          const pct = conducted > 0 ? `${s.percentage ?? Math.round((attended / conducted) * 1000) / 10}%` : '—';
          const standing = s.standing || (conducted === 0 ? 'NO_DATA' : 'SAFE');
          const badgeClass = standing === 'SHORTAGE' || standing === 'CRITICAL' ? 'badge-danger' : standing === 'WARNING' ? 'badge-warning' : 'badge-safe';
          return `
            <tr>
              <td><strong>${ui.escapeHtml(s.name)}</strong><div class="mono muted" style="font-size:11px;">${ui.escapeHtml(s.code)}</div></td>
              <td>${attended} / ${conducted}</td>
              <td>${ui.escapeHtml(pct)}</td>
              <td><span class="badge ${badgeClass}">${ui.escapeHtml(standing)}</span></td>
              <td class="muted" style="font-size:12px;">${ui.escapeHtml(s.guidance || s.recoveryGuidance || '—')}</td>
            </tr>`;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="alert alert-error">${ui.escapeHtml(err.message || 'Failed to load attendance summary.')}</td></tr>`;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!ui.requireAuth()) return;
    ui.renderShell('attendance', 'Attendance');
    const dateInput = document.getElementById('att-date');
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    loadAttendance();

    const markForm = document.getElementById('ce1-att-mark-form');
    if (markForm) {
      markForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const subjectId = document.getElementById('att-subject').value;
        const status = document.getElementById('att-status').value;
        const date = document.getElementById('att-date').value;
        try {
          await api.attendance.mark({ subjectId, status, date });
          ui.showToast(`Marked ${status}.`);
          loadAttendance();
        } catch (err) {
          ui.showToast(err.message || 'Failed to mark attendance.', 'error');
        }
      });
    }

    const calcForm = document.getElementById('ce1-att-calc-form');
    if (calcForm) {
      calcForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const resultEl = document.getElementById('ce1-calc-result');
        const payload = {
          attended: Number(document.getElementById('calc-attended').value),
          conducted: Number(document.getElementById('calc-conducted').value),
          target: Number(document.getElementById('calc-target').value) || 75,
        };
        try {
          const res = await api.attendance.calculator(payload);
          const d = res.data || {};
          resultEl.className = 'alert alert-success';
          resultEl.textContent = `Current: ${d.currentPercentage ?? 0}% · ${d.message || d.guidance || 'Calculated.'}`;
          resultEl.classList.remove('hidden');
        } catch (err) {
          resultEl.className = 'alert alert-error';
          resultEl.textContent = err.message || 'Calculation failed.';
          resultEl.classList.remove('hidden');
        }
      });
    }
  });
})(window);

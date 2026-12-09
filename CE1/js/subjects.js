'use strict';

(function (global) {
  const api = global.CE1Api;
  const ui = global.CE1UI;

  async function loadSubjects() {
    const tbody = document.getElementById('ce1-subjects-tbody');
    const errEl = document.getElementById('ce1-subjects-alert');
    try {
      const res = await api.subjects.list();
      const subjects = res.data || [];
      if (subjects.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="muted">No subjects yet. Use the form above to add one.</td></tr>';
        return;
      }
      tbody.innerHTML = subjects
        .map((s) => {
          const pct = s.totalClasses > 0 ? Math.round((s.attendedClasses / s.totalClasses) * 1000) / 10 : null;
          return `
            <tr>
              <td><strong>${ui.escapeHtml(s.name)}</strong><div class="mono muted" style="font-size:11px;">${ui.escapeHtml(s.code)}</div></td>
              <td>${ui.escapeHtml(s.teacher || '—')}</td>
              <td>${s.credits}</td>
              <td>${s.attendedClasses || 0}/${s.totalClasses || 0} ${pct !== null ? `(${pct}%)` : ''}</td>
              <td>${s.currentMarks || 0}% / ${s.targetMarks || 75}%</td>
              <td>
                <button type="button" class="btn btn-sm btn-danger" data-delete-id="${ui.escapeHtml(s._id)}">Delete</button>
              </td>
            </tr>`;
        })
        .join('');

      tbody.querySelectorAll('[data-delete-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-delete-id');
          if (!global.confirm('Delete this subject?')) return;
          try {
            await api.subjects.remove(id);
            ui.showToast('Subject deleted.');
            loadSubjects();
          } catch (err) {
            ui.showToast(err.message || 'Failed to delete subject.', 'error');
          }
        });
      });
      if (errEl) errEl.classList.add('hidden');
    } catch (err) {
      if (errEl) {
        errEl.className = 'alert alert-error';
        errEl.textContent = err.message || 'Unable to load subjects.';
        errEl.classList.remove('hidden');
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!ui.requireAuth()) return;
    ui.renderShell('subjects', 'Subjects');
    loadSubjects();

    const form = document.getElementById('ce1-subject-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          name: document.getElementById('subj-name').value.trim(),
          code: document.getElementById('subj-code').value.trim().toUpperCase(),
          teacher: document.getElementById('subj-teacher').value.trim(),
          credits: Number(document.getElementById('subj-credits').value) || 3,
          attendanceThreshold: Number(document.getElementById('subj-threshold').value) || 75,
          targetMarks: Number(document.getElementById('subj-target').value) || 75,
        };
        try {
          await api.subjects.create(payload);
          form.reset();
          document.getElementById('subj-credits').value = '3';
          document.getElementById('subj-threshold').value = '75';
          document.getElementById('subj-target').value = '75';
          ui.showToast('Subject created.');
          loadSubjects();
        } catch (err) {
          ui.showToast(err.message || 'Failed to create subject.', 'error');
        }
      });
    }
  });
})(window);

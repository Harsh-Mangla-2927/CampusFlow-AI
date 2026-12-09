'use strict';

(function (global) {
  const api = global.CE1Api;
  const ui = global.CE1UI;

  async function populateSubjectsDropdown() {
    const sel = document.getElementById('task-subject');
    if (!sel) return;
    try {
      const res = await api.subjects.list();
      const subjects = res.data || [];
      sel.innerHTML = '<option value="">General (No Subject)</option>' +
        subjects.map((s) => `<option value="${ui.escapeHtml(s._id)}">${ui.escapeHtml(s.code)} — ${ui.escapeHtml(s.name)}</option>`).join('');
    } catch (_) {}
  }

  async function loadTasks() {
    const filter = document.getElementById('task-filter')?.value || '';
    const listEl = document.getElementById('ce1-tasks-list');
    try {
      const res = await api.tasks.list(filter);
      const tasks = res.data || [];
      if (tasks.length === 0) {
        listEl.innerHTML = '<div class="muted">No tasks found for this filter.</div>';
        return;
      }
      listEl.innerHTML = tasks
        .map((t) => {
          const isDone = t.status === 'Completed';
          const lvl = (t.priorityLevel || 'MEDIUM').toLowerCase();
          return `
            <div class="list-item">
              <div style="flex:1;">
                <div style="font-weight:600;${isDone ? 'text-decoration:line-through;opacity:0.65;' : ''}">
                  ${ui.escapeHtml(t.title)}
                </div>
                <div class="muted" style="font-size:12px;margin-top:2px;">
                  ${ui.escapeHtml(t.type)} · ${ui.escapeHtml(t.subject?.name || 'General')} · Due ${ui.formatDateTime(t.deadline)} · ${t.estimatedHours}h · Status: <strong>${ui.escapeHtml(t.status)}</strong>
                </div>
                ${t.priorityExplanation ? `<div class="muted" style="font-size:12px;margin-top:4px;">${ui.escapeHtml(t.priorityExplanation)}</div>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="badge badge-${lvl}">${ui.escapeHtml(t.priorityLevel || 'MEDIUM')} (${t.priorityScore ?? 0})</span>
                <button type="button" class="btn btn-sm" data-toggle-id="${ui.escapeHtml(t._id)}" data-next-status="${isDone ? 'Pending' : 'Completed'}">
                  ${isDone ? 'Reopen' : 'Complete'}
                </button>
                <button type="button" class="btn btn-sm btn-danger" data-delete-id="${ui.escapeHtml(t._id)}">Delete</button>
              </div>
            </div>`;
        })
        .join('');

      listEl.querySelectorAll('[data-toggle-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-toggle-id');
          const status = btn.getAttribute('data-next-status');
          try {
            await api.tasks.update(id, { status });
            ui.showToast(`Task marked ${status}.`);
            loadTasks();
          } catch (err) {
            ui.showToast(err.message || 'Failed to update task.', 'error');
          }
        });
      });

      listEl.querySelectorAll('[data-delete-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-delete-id');
          if (!global.confirm('Delete this task?')) return;
          try {
            await api.tasks.remove(id);
            ui.showToast('Task deleted.');
            loadTasks();
          } catch (err) {
            ui.showToast(err.message || 'Failed to delete task.', 'error');
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div class="alert alert-error">${ui.escapeHtml(err.message || 'Failed to load tasks.')}</div>`;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!ui.requireAuth()) return;
    ui.renderShell('tasks', 'Tasks & Priority');
    populateSubjectsDropdown();
    loadTasks();

    const filterSel = document.getElementById('task-filter');
    if (filterSel) filterSel.addEventListener('change', loadTasks);

    const form = document.getElementById('ce1-task-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const subjectVal = document.getElementById('task-subject').value;
        const payload = {
          title: document.getElementById('task-title').value.trim(),
          subject: subjectVal || null,
          type: document.getElementById('task-type').value,
          deadline: document.getElementById('task-deadline').value,
          estimatedHours: Number(document.getElementById('task-hours').value) || 2,
          academicWeight: document.getElementById('task-weight').value,
          difficulty: document.getElementById('task-difficulty').value,
          description: document.getElementById('task-desc').value.trim(),
        };
        try {
          await api.tasks.create(payload);
          form.reset();
          document.getElementById('task-hours').value = '2';
          ui.showToast('Task added and prioritized.');
          loadTasks();
        } catch (err) {
          ui.showToast(err.message || 'Failed to add task.', 'error');
        }
      });
    }
  });
})(window);

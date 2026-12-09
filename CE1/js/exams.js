'use strict';

(function (global) {
  const api = global.CE1Api;
  const ui = global.CE1UI;

  async function populateSubjects() {
    try {
      const res = await api.subjects.list();
      const subjects = res.data || [];
      const opts = subjects
        .map((s) => `<option value="${ui.escapeHtml(s._id)}">${ui.escapeHtml(s.code)} — ${ui.escapeHtml(s.name)}</option>`)
        .join('');
      const examSel = document.getElementById('exam-subject');
      const planSel = document.getElementById('plan-subject');
      if (examSel) examSel.innerHTML = opts || '<option value="">Add a subject first</option>';
      if (planSel) planSel.innerHTML = opts || '<option value="">Add a subject first</option>';
    } catch (_) {}
  }

  async function loadExams() {
    const listEl = document.getElementById('ce1-exams-list');
    try {
      const res = await api.exams.list();
      const exams = res.data || [];
      if (exams.length === 0) {
        listEl.innerHTML = '<div class="muted">No exams scheduled yet.</div>';
        return;
      }
      listEl.innerHTML = exams
        .map((ex) => `
          <div class="list-item">
            <div>
              <div style="font-weight:600;">${ui.escapeHtml(ex.name)}</div>
              <div class="muted" style="font-size:12px;">
                ${ui.escapeHtml(ex.subject?.name || 'Subject')} · ${ui.formatDate(ex.date)} · Difficulty: ${ui.escapeHtml(ex.difficulty)} · Target: ${ex.targetScore || 75}%
              </div>
            </div>
            <button type="button" class="btn btn-sm btn-danger" data-delete-exam="${ui.escapeHtml(ex._id)}">Delete</button>
          </div>`)
        .join('');

      listEl.querySelectorAll('[data-delete-exam]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!global.confirm('Delete this exam?')) return;
          try {
            await api.exams.remove(btn.getAttribute('data-delete-exam'));
            ui.showToast('Exam removed.');
            loadExams();
          } catch (err) {
            ui.showToast(err.message || 'Failed to delete exam.', 'error');
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div class="alert alert-error">${ui.escapeHtml(err.message || 'Failed to load exams.')}</div>`;
    }
  }

  async function loadStudyPlans() {
    const listEl = document.getElementById('ce1-plans-list');
    try {
      const res = await api.studyPlans.list();
      const plans = res.data || [];
      if (plans.length === 0) {
        listEl.innerHTML = '<div class="muted">No study plans generated yet.</div>';
        return;
      }
      listEl.innerHTML = plans
        .map((p) => {
          const days = Array.isArray(p.schedule) ? p.schedule : [];
          const completed = days.filter((d) => d.completed).length;
          return `
            <div class="card" style="margin-bottom:10px;background:var(--bg-elevated);">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <div>
                  <strong>${ui.escapeHtml(p.title)}</strong>
                  <div class="muted" style="font-size:12px;">${ui.escapeHtml(p.subject?.name || 'Subject')} · Exam ${ui.formatDate(p.examDate)} · ${completed}/${days.length} days done</div>
                </div>
                <button type="button" class="btn btn-sm btn-danger" data-delete-plan="${ui.escapeHtml(p._id)}">Delete</button>
              </div>
            </div>`;
        })
        .join('');

      listEl.querySelectorAll('[data-delete-plan]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!global.confirm('Delete this study plan?')) return;
          try {
            await api.studyPlans.remove(btn.getAttribute('data-delete-plan'));
            ui.showToast('Study plan deleted.');
            loadStudyPlans();
          } catch (err) {
            ui.showToast(err.message || 'Failed to delete study plan.', 'error');
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div class="alert alert-error">${ui.escapeHtml(err.message || 'Failed to load study plans.')}</div>`;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!ui.requireAuth()) return;
    ui.renderShell('exams', 'Exams & Study Planner');
    populateSubjects();
    loadExams();
    loadStudyPlans();

    const examForm = document.getElementById('ce1-exam-form');
    if (examForm) {
      examForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const syllabusRaw = document.getElementById('exam-syllabus').value.trim();
        const payload = {
          subject: document.getElementById('exam-subject').value,
          name: document.getElementById('exam-name').value.trim(),
          date: document.getElementById('exam-date').value,
          difficulty: document.getElementById('exam-difficulty').value,
          targetScore: Number(document.getElementById('exam-target').value) || 75,
          syllabus: syllabusRaw ? syllabusRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
        };
        try {
          await api.exams.create(payload);
          examForm.reset();
          ui.showToast('Exam scheduled.');
          loadExams();
        } catch (err) {
          ui.showToast(err.message || 'Failed to schedule exam.', 'error');
        }
      });
    }

    const planForm = document.getElementById('ce1-plan-form');
    if (planForm) {
      planForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const topicsRaw = document.getElementById('plan-topics').value.trim();
        const payload = {
          subject: document.getElementById('plan-subject').value,
          title: document.getElementById('plan-title').value.trim(),
          examDate: document.getElementById('plan-date').value,
          availableHoursPerDay: Number(document.getElementById('plan-hours').value) || 2,
          difficulty: document.getElementById('plan-difficulty').value,
          topics: topicsRaw ? topicsRaw.split(',').map((s) => s.trim()).filter(Boolean) : ['Core Revision'],
        };
        try {
          await api.studyPlans.create(payload);
          planForm.reset();
          ui.showToast('Study plan generated.');
          loadStudyPlans();
        } catch (err) {
          ui.showToast(err.message || 'Failed to generate study plan.', 'error');
        }
      });
    }
  });
})(window);

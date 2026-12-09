import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Sparkles, Upload, FileText, CheckSquare, BookOpen, Calendar,
  AlertTriangle, CheckCircle2, ArrowLeft, ArrowRight, Loader2, Trash2, Filter, Activity, RefreshCw
} from 'lucide-react';
import { Modal } from './SharedComponents';
import { aiAPI, subjectsAPI, examsAPI, tasksAPI } from '../services/api';
import { useToast } from './Toast';
import {
  collectNormalizedBranchChips,
  branchMatchesFilter,
  extractSemesterTokens,
  semesterMatchesFilter,
  extractGroupTokens,
  groupMatchesFilter,
  areSessionsEquivalent,
} from '../utils/helpers';

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15MB
const ALLOWED_EXTS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'];
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/x-png',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const TASK_TYPES = ['Assignment', 'Lab', 'Project', 'Quiz', 'Exam Preparation', 'Other'];
const PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'];

function isValidYmd(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatFileSize(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeFilterVal(v) {
  return String(v || '').trim();
}

export default function AutopilotImportModal({ isOpen, onClose, onImported }) {
  const { toast } = useToast();
  const fileInputRef = useRef(null);

  const [step, setStep] = useState(1);
  const [file, setFile] = useState(null);
  const [focusFilter, setFocusFilter] = useState('');
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [scanMeta, setScanMeta] = useState(null);

  const [subjects, setSubjects] = useState([]);
  const [attendanceUpdates, setAttendanceUpdates] = useState([]);
  const [exams, setExams] = useState([]);
  const [tasks, setTasks] = useState([]);

  const [branchFilter, setBranchFilter] = useState('ALL');
  const [semesterFilter, setSemesterFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');

  const [existingWorkspace, setExistingWorkspace] = useState({
    subjects: [],
    exams: [],
    tasks: [],
  });

  useEffect(() => {
    if (!isOpen) return;

    setStep(1);
    setFile(null);
    setFocusFilter('');
    setDragging(false);
    setScanning(false);
    setImporting(false);
    setError('');
    setWarnings([]);
    setScanMeta(null);
    setSubjects([]);
    setAttendanceUpdates([]);
    setExams([]);
    setTasks([]);
    setBranchFilter('ALL');
    setSemesterFilter('ALL');
    setGroupFilter('ALL');

    let mounted = true;
    Promise.all([
      subjectsAPI.getAll().catch(() => ({ data: [] })),
      examsAPI.getAll().catch(() => ({ data: [] })),
      tasksAPI.getAll().catch(() => ({ data: [] })),
    ]).then(([sRes, eRes, tRes]) => {
      if (!mounted) return;
      setExistingWorkspace({
        subjects: Array.isArray(sRes?.data) ? sRes.data : [],
        exams: Array.isArray(eRes?.data) ? eRes.data : [],
        tasks: Array.isArray(tRes?.data) ? tRes.data : [],
      });
    });

    return () => {
      mounted = false;
    };
  }, [isOpen]);

  const validateAndSelectFile = (candidate) => {
    if (!candidate) return;
    setError('');
    const name = String(candidate.name || '').toLowerCase();
    const mime = String(candidate.type || '').toLowerCase();
    const hasValidExt = ALLOWED_EXTS.some((ext) => name.endsWith(ext));

    if (!ALLOWED_MIMES.has(mime) && !hasValidExt) {
      setError('Unsupported file format. Please upload a PDF or image (PNG, JPG, WEBP, HEIC).');
      return;
    }
    if (candidate.size > MAX_FILE_BYTES) {
      setError('File exceeds 15MB limit. Please choose a smaller PDF or image.');
      return;
    }
    setFile(candidate);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (scanning) return;
    const dropped = e.dataTransfer?.files?.[0];
    validateAndSelectFile(dropped);
  };

  const handleScan = async () => {
    if (!file || scanning) return;
    setError('');
    setScanning(true);
    try {
      const res = await aiAPI.parseDocument(file, focusFilter);
      const data = res?.data || {};
      const stamp = Date.now();

      const parsedSubjects = (data.subjects || []).map((s, idx) => ({
        _key: `subj-${idx}-${stamp}`,
        selected: true,
        name: s.name || '',
        code: s.code || '',
        branch: normalizeFilterVal(s.branch),
        semester: normalizeFilterVal(s.semester),
        credits: s.credits ?? 3,
        targetAttendance: s.targetAttendance ?? 75,
      }));

      const parsedAttendance = (data.attendanceUpdates || []).map((a, idx) => ({
        _key: `att-${idx}-${stamp}`,
        selected: true,
        subjectCode: a.subjectCode || '',
        subjectName: a.subjectName || '',
        branch: normalizeFilterVal(a.branch),
        semester: normalizeFilterVal(a.semester),
        attendedClasses: a.attendedClasses ?? 0,
        totalClasses: a.totalClasses ?? 0,
      }));

      const parsedExams = (data.exams || []).map((e, idx) => ({
        _key: `exam-${idx}-${stamp}`,
        selected: true,
        title: e.title || '',
        subjectCode: e.subjectCode || '',
        subjectName: e.subjectName || '',
        branch: normalizeFilterVal(e.branch),
        semester: normalizeFilterVal(e.semester),
        group: normalizeFilterVal(e.group),
        session: normalizeFilterVal(e.session),
        date: e.date || '',
        totalMarks: e.totalMarks ?? 100,
        priority: e.priority || 'MEDIUM',
      }));

      const parsedTasks = (data.tasks || []).map((t, idx) => ({
        _key: `task-${idx}-${stamp}`,
        selected: true,
        title: t.title || '',
        subjectCode: t.subjectCode || '',
        subjectName: t.subjectName || '',
        branch: normalizeFilterVal(t.branch),
        semester: normalizeFilterVal(t.semester),
        dueDate: t.dueDate || '',
        type: t.type || 'Assignment',
        priority: t.priority || 'MEDIUM',
        estimatedHours: t.estimatedHours ?? 2,
      }));

      setSubjects(parsedSubjects);
      setAttendanceUpdates(parsedAttendance);
      setExams(parsedExams);
      setTasks(parsedTasks);
      setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      setScanMeta({
        documentType: (data.documentType || 'notes').toUpperCase(),
        model: data.model || 'gemini',
        fileName: data.fileName || file.name,
        truncated: Boolean(data.truncated),
      });
      setBranchFilter('ALL');
      setSemesterFilter('ALL');
      setGroupFilter('ALL');
      setStep(2);
    } catch (err) {
      setError(err.message || 'Failed to scan document with Gemini AI.');
    } finally {
      setScanning(false);
    }
  };

  // Lookups for "Existing (Will Update)" status badge
  const existingSubjectIndex = useMemo(() => {
    const byCode = new Map();
    const byName = new Map();
    for (const s of existingWorkspace.subjects) {
      const c = String(s.code || '').trim().toUpperCase();
      const n = String(s.name || '').trim().toLowerCase();
      if (c) byCode.set(c, s);
      if (n) byName.set(n, s);
    }
    return { byCode, byName };
  }, [existingWorkspace.subjects]);

  const findExistingSubject = (code, name) => {
    const c = String(code || '').trim().toUpperCase();
    const n = String(name || '').trim().toLowerCase();
    if (c && existingSubjectIndex.byCode.has(c)) return existingSubjectIndex.byCode.get(c);
    if (n && existingSubjectIndex.byName.has(n)) return existingSubjectIndex.byName.get(n);
    return null;
  };

  const isExistingExam = (ex) => {
    if (!isValidYmd(ex.date)) return false;
    const matchedSubj = findExistingSubject(ex.subjectCode, ex.subjectName);
    if (!matchedSubj) return false;
    return existingWorkspace.exams.some((existing) => {
      const existingSubjId = String(existing.subject?._id || existing.subject || '');
      if (existingSubjId !== String(matchedSubj._id)) return false;
      const existingYmd = existing.date ? String(existing.date).slice(0, 10) : '';
      if (existingYmd !== ex.date) return false;
      return areSessionsEquivalent(ex.session, '', existing.session, existing.notes);
    });
  };

  const isExistingTask = (t) => {
    if (!isValidYmd(t.dueDate)) return false;
    const matchedSubj = findExistingSubject(t.subjectCode, t.subjectName);
    const targetSubjId = matchedSubj ? String(matchedSubj._id) : '';
    const normTitle = String(t.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return existingWorkspace.tasks.some((existing) => {
      const existingSubjId = String(existing.subject?._id || existing.subject || '');
      if (existingSubjId !== targetSubjId) return false;
      const existingTitle = String(existing.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (existingTitle !== normTitle) return false;
      const existingYmd = existing.deadline ? String(existing.deadline).slice(0, 10) : '';
      return existingYmd === t.dueDate;
    });
  };

  const uniqueBranches = useMemo(
    () => collectNormalizedBranchChips([...subjects, ...attendanceUpdates, ...exams, ...tasks]),
    [subjects, attendanceUpdates, exams, tasks]
  );

  const uniqueSemesters = useMemo(() => {
    const byLower = new Map();
    [...subjects, ...attendanceUpdates, ...exams, ...tasks].forEach((item) => {
      extractSemesterTokens(item.semester).forEach((tok) => {
        const key = tok.toLowerCase();
        if (!byLower.has(key)) byLower.set(key, tok);
      });
    });
    return Array.from(byLower.values());
  }, [subjects, attendanceUpdates, exams, tasks]);

  const uniqueGroups = useMemo(() => {
    const byLower = new Map();
    exams.forEach((item) => {
      extractGroupTokens(item.group).forEach((tok) => {
        const key = tok.toLowerCase();
        if (!byLower.has(key)) byLower.set(key, tok);
      });
    });
    return Array.from(byLower.values());
  }, [exams]);

  const hasFilterChips = uniqueBranches.length > 0 || uniqueSemesters.length > 0 || uniqueGroups.length > 0;

  const getItemSubjectIdentity = (item) => {
    const code = String(item?.subjectCode || item?.code || '').trim().toUpperCase();
    if (code) return `code:${code}`;
    const name = String(item?.subjectName || item?.name || '').trim().toLowerCase();
    return name ? `name:${name}` : '';
  };

  const computeMatchingSubjectKeys = (branchVal, semVal, grpVal) => {
    const keys = new Set();
    [...subjects, ...attendanceUpdates, ...exams, ...tasks].forEach((item) => {
      const subjKey = getItemSubjectIdentity(item);
      if (!subjKey) return;
      const bMatch = branchMatchesFilter(item.branch, branchVal);
      const sMatch = semesterMatchesFilter(item.semester, semVal);
      const gMatch = grpVal === 'ALL' || !item.group || groupMatchesFilter(item.group, grpVal);
      if ((item.branch || item.semester || item.group) && bMatch && sMatch && gMatch) {
        keys.add(subjKey);
      }
    });
    return keys;
  };

  const doesRowMatchFilters = (item, branchVal, semVal, grpVal, matchingKeys) => {
    const subjKey = getItemSubjectIdentity(item);
    const branchOk =
      branchMatchesFilter(item.branch, branchVal) ||
      (!item.branch && subjKey && matchingKeys.has(subjKey));
    const semOk =
      semesterMatchesFilter(item.semester, semVal) ||
      (!item.semester && subjKey && matchingKeys.has(subjKey));
    const groupOk =
      grpVal === 'ALL' ||
      (item.group !== undefined ? groupMatchesFilter(item.group, grpVal) : true);
    return branchOk && semOk && groupOk;
  };

  const applyFilterSelection = (nextBranch, nextSem, nextGrp) => {
    setBranchFilter(nextBranch);
    setSemesterFilter(nextSem);
    setGroupFilter(nextGrp);
    const matchingKeys = computeMatchingSubjectKeys(nextBranch, nextSem, nextGrp);
    const selectByFilter = (isExamList = false) => (prev) =>
      prev.map((row) => ({
        ...row,
        selected: doesRowMatchFilters(
          row,
          nextBranch,
          nextSem,
          isExamList ? nextGrp : 'ALL',
          matchingKeys
        ),
      }));
    setSubjects(selectByFilter(false));
    setAttendanceUpdates(selectByFilter(false));
    setExams(selectByFilter(true));
    setTasks(selectByFilter(false));
  };

  const activeMatchingKeys = useMemo(
    () => computeMatchingSubjectKeys(branchFilter, semesterFilter, groupFilter),
    [subjects, attendanceUpdates, exams, tasks, branchFilter, semesterFilter, groupFilter]
  );

  const visibleSubjects = useMemo(
    () => subjects.filter((s) => doesRowMatchFilters(s, branchFilter, semesterFilter, 'ALL', activeMatchingKeys)),
    [subjects, branchFilter, semesterFilter, activeMatchingKeys]
  );
  const visibleAttendance = useMemo(
    () => attendanceUpdates.filter((a) => doesRowMatchFilters(a, branchFilter, semesterFilter, 'ALL', activeMatchingKeys)),
    [attendanceUpdates, branchFilter, semesterFilter, activeMatchingKeys]
  );
  const visibleExams = useMemo(
    () => exams.filter((e) => doesRowMatchFilters(e, branchFilter, semesterFilter, groupFilter, activeMatchingKeys)),
    [exams, branchFilter, semesterFilter, groupFilter, activeMatchingKeys]
  );
  const visibleTasks = useMemo(
    () => tasks.filter((t) => doesRowMatchFilters(t, branchFilter, semesterFilter, 'ALL', activeMatchingKeys)),
    [tasks, branchFilter, semesterFilter, activeMatchingKeys]
  );

  const updateRow = (setter, key, field, value) => {
    setter((prev) => prev.map((row) => (row._key === key ? { ...row, [field]: value } : row)));
  };

  const toggleVisibleSection = (setter, visibleRows, checked) => {
    const visibleKeys = new Set(visibleRows.map((r) => r._key));
    setter((prev) => prev.map((row) => (visibleKeys.has(row._key) ? { ...row, selected: checked } : row)));
  };

  const uncheckUndatedRows = () => {
    setExams((prev) => prev.map((e) => (!isValidYmd(e.date) ? { ...e, selected: false } : e)));
    setTasks((prev) => prev.map((t) => (!isValidYmd(t.dueDate) ? { ...t, selected: false } : t)));
  };

  const selectedSubjects = subjects.filter((s) => s.selected);
  const selectedAttendance = attendanceUpdates.filter((a) => a.selected);
  const selectedExams = exams.filter((e) => e.selected);
  const selectedTasks = tasks.filter((t) => t.selected);
  const totalSelected =
    selectedSubjects.length +
    selectedAttendance.length +
    selectedExams.length +
    selectedTasks.length;

  const invalidSelectedExams = selectedExams.filter((e) => !e.title.trim() || !isValidYmd(e.date));
  const invalidSelectedTasks = selectedTasks.filter((t) => !t.title.trim() || !isValidYmd(t.dueDate));
  const invalidSelectedSubjects = selectedSubjects.filter((s) => !s.name.trim());
  const invalidSelectedAttendance = selectedAttendance.filter(
    (a) => (!a.subjectName.trim() && !a.subjectCode.trim()) || Number(a.totalClasses) < 0 || Number(a.attendedClasses) < 0
  );
  const undatedSelectedCount =
    selectedExams.filter((e) => !isValidYmd(e.date)).length +
    selectedTasks.filter((t) => !isValidYmd(t.dueDate)).length;
  const hasValidationErrors =
    invalidSelectedExams.length > 0 ||
    invalidSelectedTasks.length > 0 ||
    invalidSelectedSubjects.length > 0 ||
    invalidSelectedAttendance.length > 0;

  const handleImport = async () => {
    if (totalSelected === 0 || hasValidationErrors || importing) return;
    setError('');
    setImporting(true);
    try {
      const payload = {
        subjects: selectedSubjects.map(({ name, code, branch, semester, credits, targetAttendance }) => ({
          name: name.trim(),
          code: code.trim().toUpperCase(),
          branch,
          semester,
          credits: Number(credits) || 3,
          targetAttendance: Number(targetAttendance) || 75,
        })),
        attendanceUpdates: selectedAttendance.map(({ subjectCode, subjectName, branch, semester, attendedClasses, totalClasses }) => ({
          subjectCode: subjectCode.trim().toUpperCase(),
          subjectName: subjectName.trim(),
          branch,
          semester,
          attendedClasses: Math.max(0, Number(attendedClasses) || 0),
          totalClasses: Math.max(0, Number(totalClasses) || 0),
        })),
        exams: selectedExams.map(({ title, subjectCode, subjectName, branch, semester, group, session, date, totalMarks, priority }) => ({
          title: title.trim(),
          subjectCode: subjectCode.trim().toUpperCase(),
          subjectName: subjectName.trim(),
          branch,
          semester,
          group: group.trim(),
          session: session.trim(),
          date,
          totalMarks: Number(totalMarks) || 100,
          priority,
        })),
        tasks: selectedTasks.map(({ title, subjectCode, subjectName, branch, semester, dueDate, type, priority, estimatedHours }) => ({
          title: title.trim(),
          subjectCode: subjectCode.trim().toUpperCase(),
          subjectName: subjectName.trim(),
          branch,
          semester,
          dueDate,
          type,
          priority,
          estimatedHours: Number(estimatedHours) || 2,
        })),
      };

      const res = await aiAPI.importExtracted(payload);
      const sum = res?.data?.summary || {};
      const parts = [];
      const totalSubj = (sum.subjectsCreated || 0) + (sum.subjectsUpdated || 0);
      if (totalSubj > 0) parts.push(`${totalSubj} subject${totalSubj === 1 ? '' : 's'}`);
      if (sum.attendanceUpdated > 0) parts.push(`${sum.attendanceUpdated} attendance record${sum.attendanceUpdated === 1 ? '' : 's'}`);
      const totalExams = (sum.examsCreated || 0) + (sum.examsUpdated || 0);
      if (totalExams > 0) {
        parts.push(`${totalExams} exam${totalExams === 1 ? '' : 's'} (${sum.examsCreated || 0} new, ${sum.examsUpdated || 0} updated)`);
      }
      const totalTasks = (sum.tasksCreated || 0) + (sum.tasksUpdated || 0);
      if (totalTasks > 0) {
        parts.push(`${totalTasks} task${totalTasks === 1 ? '' : 's'} (${sum.tasksCreated || 0} new, ${sum.tasksUpdated || 0} updated)`);
      }

      toast.success(
        parts.length > 0
          ? `Scanner synced ${parts.join(', ')} into your workspace.`
          : 'Scanner sync completed.'
      );
      if (typeof onImported === 'function') {
        await onImported(res?.data);
      }
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to import selected items.');
    } finally {
      setImporting(false);
    }
  };

  const visibleSelectedSubjCount = visibleSubjects.filter((s) => s.selected).length;
  const visibleSelectedAttCount = visibleAttendance.filter((a) => a.selected).length;
  const visibleSelectedExamCount = visibleExams.filter((e) => e.selected).length;
  const visibleSelectedTaskCount = visibleTasks.filter((t) => t.selected).length;

  const existingBadge = (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '1px 6px',
        background: 'rgba(16, 185, 129, 0.14)',
        border: '1px solid rgba(16, 185, 129, 0.4)',
        color: '#10B981',
        fontFamily: 'var(--font-mono)',
        fontSize: 10,
        fontWeight: 700,
      }}
    >
      <RefreshCw size={9} />
      Existing (Will Update)
    </span>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!scanning && !importing) onClose(); }}
      title="AI ACADEMIC SCANNER"
      maxWidth={900}
    >
      {/* Telemetry Step Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          padding: '10px 14px',
          background: '#0A0A0A',
          border: '1px solid var(--border)',
          marginBottom: 'var(--s5)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
          <span
            style={{
              padding: '2px 8px',
              background: step === 1 ? 'rgba(255, 77, 0, 0.16)' : 'var(--bg-elevated)',
              border: `1px solid ${step === 1 ? '#FF4D00' : 'var(--border)'}`,
              color: step === 1 ? '#FF4D00' : 'var(--fg-muted)',
              fontWeight: 700,
              letterSpacing: '0.08em',
            }}
          >
            01 // CAPTURE OR UPLOAD
          </span>
          <span style={{ color: 'var(--fg-faint)' }}>&rarr;</span>
          <span
            style={{
              padding: '2px 8px',
              background: step === 2 ? 'rgba(255, 77, 0, 0.16)' : 'var(--bg-elevated)',
              border: `1px solid ${step === 2 ? '#FF4D00' : 'var(--border)'}`,
              color: step === 2 ? '#FF4D00' : 'var(--fg-muted)',
              fontWeight: 700,
              letterSpacing: '0.08em',
            }}
          >
            02 // REVIEW &amp; SYNC
          </span>
        </div>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-faint)', letterSpacing: '0.1em' }}>
          GEMINI UNIVERSAL MULTIMODAL
        </span>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert" style={{ marginBottom: 'var(--s4)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      {step === 1 ? (
        <div>
          <p style={{ fontSize: 13, color: 'var(--fg-secondary)', marginBottom: 'var(--s4)', lineHeight: 1.55 }}>
            Upload or snap a photo of <strong>any academic material</strong> — exam datesheets, UMS/Chalkpad attendance screenshots, assignment/lab handouts, weekly timetables, course syllabi, or whiteboard announcements.
          </p>

          {/* Drop Zone */}
          <div
            role="button"
            tabIndex={0}
            aria-label="Upload academic PDF or photo"
            onClick={() => { if (!scanning) fileInputRef.current?.click(); }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !scanning) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!scanning) setDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragging(false);
            }}
            onDrop={handleDrop}
            style={{
              padding: '34px 24px',
              background: dragging ? 'rgba(255, 77, 0, 0.08)' : '#0A0A0A',
              border: `1.5px dashed ${dragging ? '#FF4D00' : file ? 'var(--border-strong)' : '#333333'}`,
              textAlign: 'center',
              cursor: scanning ? 'not-allowed' : 'pointer',
              transition: 'border-color 0.15s ease, background 0.15s ease',
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              style={{ display: 'none' }}
              onChange={(e) => validateAndSelectFile(e.target.files?.[0])}
              id="autopilot-file-input"
            />

            {scanning ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                <Loader2 size={28} style={{ color: '#FF4D00', animation: 'spin 1s linear infinite' }} />
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fg-primary)' }}>
                  Scanning document with Gemini AI...
                </div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#FF4D00', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                  EXTRACTING SUBJECTS · ATTENDANCE · EXAMS · DEADLINES
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 44,
                    height: 44,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'rgba(255, 77, 0, 0.1)',
                    border: '1px solid rgba(255, 77, 0, 0.35)',
                    color: '#FF4D00',
                  }}
                >
                  <Upload size={20} strokeWidth={2} />
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fg-primary)' }}>
                  Drag &amp; drop any photo or PDF here, or click to capture/browse
                </div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-muted)', letterSpacing: '0.06em' }}>
                  PHOTOS · SCREENSHOTS · MULTI-PAGE PDFS (PNG, JPG, WEBP, HEIC, PDF · MAX 15MB)
                </div>
              </div>
            )}
          </div>

          {file && !scanning && (
            <div
              style={{
                marginTop: 'var(--s4)',
                padding: '12px 14px',
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border)',
                borderLeft: '3px solid #FF4D00',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <FileText size={16} style={{ color: '#FF4D00', flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.name}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-muted)' }}>
                    {formatFileSize(file.size)} · READY TO SCAN
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setFile(null)}
                aria-label="Remove selected file"
                style={{ color: 'var(--fg-muted)' }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          )}

          {/* Optional Cohort / Focus Filter */}
          <div style={{ marginTop: 'var(--s4)' }}>
            <label
              htmlFor="scanner-focus-input"
              style={{
                display: 'block',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                fontWeight: 700,
                color: 'var(--fg-secondary)',
                letterSpacing: '0.06em',
                marginBottom: 6,
                textTransform: 'uppercase',
              }}
            >
              Cohort / Focus Filter (Optional)
            </label>
            <input
              id="scanner-focus-input"
              type="text"
              className="form-input"
              value={focusFilter}
              disabled={scanning}
              onChange={(e) => setFocusFilter(e.target.value)}
              placeholder="e.g., CSE-AIML 5 Sem or leave blank for all"
              style={{ fontSize: 13, background: '#0E0E0E' }}
            />
            <div style={{ fontSize: 11, color: 'var(--fg-faint)', marginTop: 4 }}>
              When specified on large multi-branch PDFs, Gemini extracts only entries matching that cohort to keep output fast and complete.
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 'var(--s6)', paddingTop: 'var(--s4)', borderTop: '1px solid var(--border)' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={scanning}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleScan}
              disabled={!file || scanning}
              id="btn-autopilot-scan"
              style={{ background: '#FF4D00', borderColor: '#FF4D00', color: '#0A0A0A', fontWeight: 700, gap: 6 }}
            >
              <Sparkles size={14} />
              <span>{scanning ? 'Scanning with Gemini AI...' : 'Scan Document'}</span>
              {!scanning && <ArrowRight size={14} />}
            </button>
          </div>
        </div>
      ) : (
        <div>
          {/* Telemetry Summary */}
          <div
            style={{
              padding: '12px 14px',
              background: '#0A0A0A',
              border: '1px solid var(--border)',
              borderLeft: '3px solid #FF4D00',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              marginBottom: 'var(--s4)',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: '#FF4D00', letterSpacing: '0.08em' }}>
                <span>SCAN COMPLETE // {scanMeta?.fileName}</span>
                {scanMeta?.documentType && (
                  <span style={{ padding: '1px 7px', background: 'rgba(255, 77, 0, 0.16)', border: '1px solid rgba(255, 77, 0, 0.4)', color: '#FAFAFA', fontSize: 10 }}>
                    TYPE: {scanMeta.documentType}
                  </span>
                )}
                {scanMeta?.truncated && (
                  <span style={{ padding: '1px 7px', background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.4)', color: '#F59E0B', fontSize: 10 }}>
                    RECOVERED
                  </span>
                )}
              </div>
              <div style={{ fontSize: 13, color: 'var(--fg-secondary)', marginTop: 4 }}>
                Detected <strong>{subjects.length}</strong> subject(s), <strong>{attendanceUpdates.length}</strong> attendance update(s), <strong>{exams.length}</strong> exam(s), and <strong>{tasks.length}</strong> task(s).
              </div>
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, padding: '4px 10px', background: 'var(--bg-elevated)', border: '1px solid var(--border)', color: 'var(--fg-primary)' }}>
              {totalSelected} SELECTED
            </div>
          </div>

          {/* Dynamic Branch / Semester / Group Filter Chips */}
          {hasFilterChips && (
            <div
              style={{
                padding: '10px 12px',
                background: '#0E0E0E',
                border: '1px solid var(--border)',
                marginBottom: 'var(--s4)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
              aria-label="Filter extracted items by branch, semester, and group"
            >
              {uniqueBranches.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-muted)', display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 4 }}>
                    <Filter size={11} style={{ color: '#FF4D00' }} />
                    BRANCH:
                  </span>
                  {['ALL', ...uniqueBranches].map((b) => {
                    const active = branchFilter === b;
                    return (
                      <button
                        key={b}
                        type="button"
                        onClick={() => applyFilterSelection(b, semesterFilter, groupFilter)}
                        style={{
                          padding: '3px 9px',
                          fontSize: 11,
                          fontFamily: 'var(--font-mono)',
                          fontWeight: active ? 700 : 500,
                          background: active ? 'rgba(255, 77, 0, 0.18)' : 'var(--bg-elevated)',
                          border: `1px solid ${active ? '#FF4D00' : 'var(--border)'}`,
                          color: active ? '#FF4D00' : 'var(--fg-secondary)',
                          cursor: 'pointer',
                        }}
                      >
                        {b}
                      </button>
                    );
                  })}
                </div>
              )}

              {uniqueSemesters.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-muted)', marginRight: 4 }}>
                    SEMESTER:
                  </span>
                  {['ALL', ...uniqueSemesters].map((sem) => {
                    const active = semesterFilter === sem;
                    return (
                      <button
                        key={sem}
                        type="button"
                        onClick={() => applyFilterSelection(branchFilter, sem, groupFilter)}
                        style={{
                          padding: '3px 9px',
                          fontSize: 11,
                          fontFamily: 'var(--font-mono)',
                          fontWeight: active ? 700 : 500,
                          background: active ? 'rgba(255, 77, 0, 0.18)' : 'var(--bg-elevated)',
                          border: `1px solid ${active ? '#FF4D00' : 'var(--border)'}`,
                          color: active ? '#FF4D00' : 'var(--fg-secondary)',
                          cursor: 'pointer',
                        }}
                      >
                        {sem === 'ALL' ? 'ALL' : /^\d+$/.test(sem) ? `${sem} SEM` : sem}
                      </button>
                    );
                  })}
                </div>
              )}

              {uniqueGroups.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-muted)', marginRight: 4 }}>
                    GROUP:
                  </span>
                  {['ALL', ...uniqueGroups].map((grp) => {
                    const active = groupFilter === grp;
                    return (
                      <button
                        key={grp}
                        type="button"
                        onClick={() => applyFilterSelection(branchFilter, semesterFilter, grp)}
                        style={{
                          padding: '3px 9px',
                          fontSize: 11,
                          fontFamily: 'var(--font-mono)',
                          fontWeight: active ? 700 : 500,
                          background: active ? 'rgba(255, 77, 0, 0.18)' : 'var(--bg-elevated)',
                          border: `1px solid ${active ? '#FF4D00' : 'var(--border)'}`,
                          color: active ? '#FF4D00' : 'var(--fg-secondary)',
                          cursor: 'pointer',
                        }}
                      >
                        {grp}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(warnings.length > 0 || undatedSelectedCount > 0) && (
            <div className="alert alert-warning" style={{ marginBottom: 'var(--s4)', fontSize: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: warnings.length > 0 ? 4 : 0 }}>
                <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertTriangle size={14} />
                  <span>Review Notes</span>
                </div>
                {undatedSelectedCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={uncheckUndatedRows}
                    style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: '#F59E0B', padding: '2px 8px', border: '1px solid rgba(245,158,11,0.35)' }}
                  >
                    Uncheck {undatedSelectedCount} undated item{undatedSelectedCount === 1 ? '' : 's'}
                  </button>
                )}
              </div>
              {warnings.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {warnings.map((w, idx) => <li key={idx}>{w}</li>)}
                </ul>
              )}
            </div>
          )}

          {subjects.length === 0 && attendanceUpdates.length === 0 && exams.length === 0 && tasks.length === 0 ? (
            <div style={{ padding: '32px 20px', textAlign: 'center', background: '#0A0A0A', border: '1px solid var(--border)' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fg-primary)', marginBottom: 6 }}>
                No structured academic items detected
              </div>
              <p style={{ fontSize: 12, color: 'var(--fg-muted)', marginBottom: 0 }}>
                Try uploading a sharper screenshot/photo or adjusting the optional Cohort / Focus filter.
              </p>
            </div>
          ) : (
            <div style={{ maxHeight: '50vh', overflowY: 'auto', paddingRight: 4, display: 'flex', flexDirection: 'column', gap: 'var(--s5)' }}>
              {/* ATTENDANCE UPDATES SECTION */}
              {visibleAttendance.length > 0 && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--fg-primary)', letterSpacing: '0.08em' }}>
                      <Activity size={13} style={{ color: '#FF4D00' }} />
                      <span>ATTENDANCE UPDATES ({visibleSelectedAttCount}/{visibleAttendance.length})</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}
                      onClick={() => toggleVisibleSection(setAttendanceUpdates, visibleAttendance, visibleSelectedAttCount !== visibleAttendance.length)}
                    >
                      {visibleSelectedAttCount === visibleAttendance.length ? 'Uncheck All' : 'Check All'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {visibleAttendance.map((att) => {
                      const tot = Number(att.totalClasses) || 0;
                      const atd = Number(att.attendedClasses) || 0;
                      const pct = tot > 0 ? Math.round((atd / tot) * 1000) / 10 : 0;
                      const pctColor = pct < 75 ? '#EF4444' : pct <= 77 ? '#F59E0B' : '#10B981';
                      const matchedExisting = Boolean(findExistingSubject(att.subjectCode, att.subjectName));

                      return (
                        <div
                          key={att._key}
                          style={{
                            padding: '10px 12px',
                            background: att.selected ? '#141414' : '#0B0B0B',
                            border: `1px solid ${att.selected ? '#333333' : 'var(--border)'}`,
                            opacity: att.selected ? 1 : 0.55,
                          }}
                        >
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '24px 1.6fr 0.9fr 86px 86px 72px',
                              gap: 8,
                              alignItems: 'center',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={att.selected}
                              onChange={(e) => updateRow(setAttendanceUpdates, att._key, 'selected', e.target.checked)}
                              aria-label={`Select attendance for ${att.subjectName}`}
                              style={{ accentColor: '#FF4D00', width: 15, height: 15, cursor: 'pointer' }}
                            />
                            <input
                              className="form-input"
                              value={att.subjectName}
                              placeholder="Subject name"
                              onChange={(e) => updateRow(setAttendanceUpdates, att._key, 'subjectName', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12 }}
                            />
                            <input
                              className="form-input"
                              value={att.subjectCode}
                              placeholder="CODE"
                              onChange={(e) => updateRow(setAttendanceUpdates, att._key, 'subjectCode', e.target.value.toUpperCase())}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              className="form-input"
                              value={att.attendedClasses}
                              title="Attended Classes"
                              onChange={(e) => updateRow(setAttendanceUpdates, att._key, 'attendedClasses', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              className="form-input"
                              value={att.totalClasses}
                              title="Total Conducted Classes"
                              onChange={(e) => updateRow(setAttendanceUpdates, att._key, 'totalClasses', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <div
                              style={{
                                fontFamily: 'var(--font-mono)',
                                fontSize: 12,
                                fontWeight: 700,
                                textAlign: 'right',
                                color: pctColor,
                              }}
                            >
                              {pct}%
                            </div>
                          </div>
                          {matchedExisting && (
                            <div style={{ marginTop: 6, paddingLeft: 32 }}>{existingBadge}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SUBJECTS SECTION */}
              {visibleSubjects.length > 0 && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--fg-primary)', letterSpacing: '0.08em' }}>
                      <BookOpen size={13} style={{ color: '#FF4D00' }} />
                      <span>SUBJECTS ({visibleSelectedSubjCount}/{visibleSubjects.length})</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}
                      onClick={() => toggleVisibleSection(setSubjects, visibleSubjects, visibleSelectedSubjCount !== visibleSubjects.length)}
                    >
                      {visibleSelectedSubjCount === visibleSubjects.length ? 'Uncheck All' : 'Check All'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {visibleSubjects.map((s) => {
                      const isExistingSubj = Boolean(findExistingSubject(s.code, s.name));
                      return (
                        <div
                          key={s._key}
                          style={{
                            padding: '10px 12px',
                            background: s.selected ? '#141414' : '#0B0B0B',
                            border: `1px solid ${s.selected && !s.name.trim() ? 'var(--danger)' : s.selected ? '#333333' : 'var(--border)'}`,
                            opacity: s.selected ? 1 : 0.55,
                          }}
                        >
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '24px 1.6fr 0.9fr 76px 88px',
                              gap: 8,
                              alignItems: 'center',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={s.selected}
                              onChange={(e) => updateRow(setSubjects, s._key, 'selected', e.target.checked)}
                              aria-label={`Select subject ${s.name}`}
                              style={{ accentColor: '#FF4D00', width: 15, height: 15, cursor: 'pointer' }}
                            />
                            <input
                              className="form-input"
                              value={s.name}
                              placeholder="Subject name"
                              onChange={(e) => updateRow(setSubjects, s._key, 'name', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12 }}
                            />
                            <input
                              className="form-input"
                              value={s.code}
                              placeholder="CODE (optional)"
                              onChange={(e) => updateRow(setSubjects, s._key, 'code', e.target.value.toUpperCase())}
                              style={{
                                padding: '6px 8px',
                                fontSize: 12,
                                fontFamily: 'var(--font-mono)',
                                borderColor: s.selected && !s.code.trim() ? 'rgba(245,158,11,0.45)' : undefined,
                              }}
                            />
                            <input
                              type="number"
                              className="form-input"
                              min={1}
                              max={6}
                              value={s.credits}
                              title="Credits (1-6)"
                              onChange={(e) => updateRow(setSubjects, s._key, 'credits', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <input
                              type="number"
                              className="form-input"
                              min={0}
                              max={100}
                              value={s.targetAttendance}
                              title="Target Attendance %"
                              onChange={(e) => updateRow(setSubjects, s._key, 'targetAttendance', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                          </div>
                          {(s.branch || s.semester || isExistingSubj) && (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, paddingLeft: 32, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-muted)' }}>
                              {isExistingSubj && existingBadge}
                              {s.branch && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)' }}>{s.branch}</span>}
                              {s.semester && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)' }}>SEM {s.semester}</span>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* EXAMS SECTION */}
              {visibleExams.length > 0 && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--fg-primary)', letterSpacing: '0.08em' }}>
                      <Calendar size={13} style={{ color: '#FF4D00' }} />
                      <span>EXAMS ({visibleSelectedExamCount}/{visibleExams.length})</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}
                      onClick={() => toggleVisibleSection(setExams, visibleExams, visibleSelectedExamCount !== visibleExams.length)}
                    >
                      {visibleSelectedExamCount === visibleExams.length ? 'Uncheck All' : 'Check All'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {visibleExams.map((ex) => {
                      const dateInvalid = ex.selected && !isValidYmd(ex.date);
                      const existingEx = isExistingExam(ex);
                      return (
                        <div
                          key={ex._key}
                          style={{
                            padding: '10px 12px',
                            background: ex.selected ? '#141414' : '#0B0B0B',
                            border: `1px solid ${dateInvalid ? 'var(--danger)' : ex.selected ? '#333333' : 'var(--border)'}`,
                            opacity: ex.selected ? 1 : 0.55,
                          }}
                        >
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '24px 1.35fr 0.8fr 96px 136px 74px 90px',
                              gap: 8,
                              alignItems: 'center',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={ex.selected}
                              onChange={(e) => updateRow(setExams, ex._key, 'selected', e.target.checked)}
                              aria-label={`Select exam ${ex.title}`}
                              style={{ accentColor: '#FF4D00', width: 15, height: 15, cursor: 'pointer' }}
                            />
                            <input
                              className="form-input"
                              value={ex.title}
                              placeholder="Exam title"
                              onChange={(e) => updateRow(setExams, ex._key, 'title', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12 }}
                            />
                            <input
                              className="form-input"
                              value={ex.subjectCode}
                              placeholder="CODE"
                              onChange={(e) => updateRow(setExams, ex._key, 'subjectCode', e.target.value.toUpperCase())}
                              style={{
                                padding: '6px 8px',
                                fontSize: 12,
                                fontFamily: 'var(--font-mono)',
                                borderColor: ex.selected && !ex.subjectCode.trim() ? 'rgba(245,158,11,0.45)' : undefined,
                              }}
                            />
                            <input
                              className="form-input"
                              value={ex.group}
                              placeholder="Group"
                              title="Batch Group (e.g. Group DS)"
                              onChange={(e) => updateRow(setExams, ex._key, 'group', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 11, fontFamily: 'var(--font-mono)' }}
                            />
                            <input
                              type="date"
                              className="form-input"
                              value={ex.date}
                              onChange={(e) => updateRow(setExams, ex._key, 'date', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <input
                              type="number"
                              className="form-input"
                              min={1}
                              max={1000}
                              value={ex.totalMarks}
                              title="Total Marks"
                              onChange={(e) => updateRow(setExams, ex._key, 'totalMarks', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <select
                              className="form-select"
                              value={ex.priority}
                              onChange={(e) => updateRow(setExams, ex._key, 'priority', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 11, fontFamily: 'var(--font-mono)' }}
                            >
                              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>
                          </div>
                          {(ex.branch || ex.semester || ex.session || ex.subjectName || ex.group || existingEx) && (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, paddingLeft: 32, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-muted)' }}>
                              {existingEx && existingBadge}
                              {ex.subjectName && ex.subjectName !== ex.subjectCode && (
                                <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)', color: 'var(--fg-secondary)' }}>{ex.subjectName}</span>
                              )}
                              {ex.group && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)', color: '#FAFAFA' }}>{ex.group}</span>}
                              {ex.branch && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)' }}>{ex.branch}</span>}
                              {ex.semester && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)' }}>SEM {ex.semester}</span>}
                              {ex.session && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)', color: '#FF4D00' }}>{ex.session}</span>}
                            </div>
                          )}
                          {dateInvalid && (
                            <div style={{ fontSize: 11, color: 'var(--danger)', marginTop: 4, paddingLeft: 32 }}>
                              Please enter a valid exam date before importing (or uncheck this item).
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TASKS SECTION */}
              {visibleTasks.length > 0 && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: 'var(--fg-primary)', letterSpacing: '0.08em' }}>
                      <CheckSquare size={13} style={{ color: '#FF4D00' }} />
                      <span>TASKS &amp; DEADLINES ({visibleSelectedTaskCount}/{visibleTasks.length})</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}
                      onClick={() => toggleVisibleSection(setTasks, visibleTasks, visibleSelectedTaskCount !== visibleTasks.length)}
                    >
                      {visibleSelectedTaskCount === visibleTasks.length ? 'Uncheck All' : 'Check All'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {visibleTasks.map((t) => {
                      const dueInvalid = t.selected && !isValidYmd(t.dueDate);
                      const existingTsk = isExistingTask(t);
                      return (
                        <div
                          key={t._key}
                          style={{
                            padding: '10px 12px',
                            background: t.selected ? '#141414' : '#0B0B0B',
                            border: `1px solid ${dueInvalid ? 'var(--danger)' : t.selected ? '#333333' : 'var(--border)'}`,
                            opacity: t.selected ? 1 : 0.55,
                          }}
                        >
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '24px 1.4fr 0.8fr 140px 115px 92px 66px',
                              gap: 8,
                              alignItems: 'center',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={t.selected}
                              onChange={(e) => updateRow(setTasks, t._key, 'selected', e.target.checked)}
                              aria-label={`Select task ${t.title}`}
                              style={{ accentColor: '#FF4D00', width: 15, height: 15, cursor: 'pointer' }}
                            />
                            <input
                              className="form-input"
                              value={t.title}
                              placeholder="Task title"
                              onChange={(e) => updateRow(setTasks, t._key, 'title', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12 }}
                            />
                            <input
                              className="form-input"
                              value={t.subjectCode}
                              placeholder="CODE"
                              onChange={(e) => updateRow(setTasks, t._key, 'subjectCode', e.target.value.toUpperCase())}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <input
                              type="date"
                              className="form-input"
                              value={t.dueDate}
                              onChange={(e) => updateRow(setTasks, t._key, 'dueDate', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                            <select
                              className="form-select"
                              value={t.type}
                              onChange={(e) => updateRow(setTasks, t._key, 'type', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 11 }}
                            >
                              {TASK_TYPES.map((tp) => <option key={tp} value={tp}>{tp}</option>)}
                            </select>
                            <select
                              className="form-select"
                              value={t.priority}
                              onChange={(e) => updateRow(setTasks, t._key, 'priority', e.target.value)}
                              style={{ padding: '6px 8px', fontSize: 11, fontFamily: 'var(--font-mono)' }}
                            >
                              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>
                            <input
                              type="number"
                              step="0.5"
                              min={0.5}
                              max={100}
                              className="form-input"
                              value={t.estimatedHours}
                              title="Estimated hours"
                              onChange={(e) => updateRow(setTasks, t._key, 'estimatedHours', e.target.value)}
                              style={{ padding: '6px 6px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
                            />
                          </div>
                          {(t.branch || t.semester || existingTsk) && (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, paddingLeft: 32, fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-muted)' }}>
                              {existingTsk && existingBadge}
                              {t.branch && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)' }}>{t.branch}</span>}
                              {t.semester && <span style={{ padding: '1px 6px', background: '#0A0A0A', border: '1px solid var(--border)' }}>SEM {t.semester}</span>}
                            </div>
                          )}
                          {dueInvalid && (
                            <div style={{ fontSize: 11, color: 'var(--danger)', marginTop: 4, paddingLeft: 32 }}>
                              Please enter a valid due date before importing (or uncheck this task).
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Review Footer */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginTop: 'var(--s6)', paddingTop: 'var(--s4)', borderTop: '1px solid var(--border)' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => { setStep(1); setError(''); }}
              disabled={importing}
              style={{ gap: 6 }}
            >
              <ArrowLeft size={14} />
              <span>Scan Another File</span>
            </button>

            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={importing}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleImport}
                disabled={importing || totalSelected === 0 || hasValidationErrors}
                id="btn-autopilot-import-confirm"
                style={{ background: '#FF4D00', borderColor: '#FF4D00', color: '#0A0A0A', fontWeight: 700, gap: 6 }}
              >
                <CheckCircle2 size={14} />
                <span>{importing ? 'Syncing...' : `Import to Workspace (${totalSelected})`}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

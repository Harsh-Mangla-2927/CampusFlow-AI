/**
 * AI Academic Scanner Document Parser Service — CampusFlow AI
 *
 * Uses our working Google Gemini client pattern (@google/genai):
 *  - Multimodal inlineData ingestion for PDF and images (PNG, JPEG, WEBP, HEIC, HEIF)
 *  - 16384 maxOutputTokens + strict cohort focus filtering + concise titles + group separation
 *  - safeParseGeminiJSON truncation recovery across subjects, attendanceUpdates, exams, tasks
 *  - Strict zero-duplicate upserts for Subjects, Exams (via findOneAndUpdate), Tasks, and Attendance
 */

'use strict';

const { GoogleGenAI, Type } = require('@google/genai');
const Subject = require('../models/Subject');
const Exam = require('../models/Exam');
const Task = require('../models/Task');
const { calculateTaskPriority } = require('./priorityEngine');
const {
  getApiKey,
  getModelName,
  FALLBACK_MODEL,
  mapGeminiError,
} = require('./chatService');

const MAX_SCANNER_OUTPUT_TOKENS = 16384;
const VALID_TASK_TYPES = ['Assignment', 'Lab', 'Project', 'Quiz', 'Exam Preparation', 'Other'];
const VALID_PRIORITIES = new Set(['HIGH', 'MEDIUM', 'LOW']);
const VALID_DOC_TYPES = new Set(['datesheet', 'attendance', 'syllabus', 'assignment', 'timetable', 'notes']);
const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const EXTRACTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentType: { type: Type.STRING },
    subjects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          code: { type: Type.STRING },
          name: { type: Type.STRING },
          branch: { type: Type.STRING },
          semester: { type: Type.STRING },
          credits: { type: Type.INTEGER },
          targetAttendance: { type: Type.NUMBER },
        },
        required: ['code', 'name', 'credits', 'targetAttendance'],
      },
    },
    attendanceUpdates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          subjectCode: { type: Type.STRING },
          subjectName: { type: Type.STRING },
          branch: { type: Type.STRING },
          semester: { type: Type.STRING },
          attendedClasses: { type: Type.INTEGER },
          totalClasses: { type: Type.INTEGER },
        },
        required: ['subjectCode', 'subjectName', 'attendedClasses', 'totalClasses'],
      },
    },
    exams: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          subjectCode: { type: Type.STRING },
          subjectName: { type: Type.STRING },
          branch: { type: Type.STRING },
          semester: { type: Type.STRING },
          group: { type: Type.STRING },
          session: { type: Type.STRING },
          date: { type: Type.STRING, nullable: true },
          totalMarks: { type: Type.NUMBER },
          priority: { type: Type.STRING },
        },
        required: ['title', 'subjectCode', 'subjectName', 'group', 'session', 'date', 'totalMarks', 'priority'],
      },
    },
    tasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          subjectCode: { type: Type.STRING },
          subjectName: { type: Type.STRING },
          branch: { type: Type.STRING },
          semester: { type: Type.STRING },
          dueDate: { type: Type.STRING, nullable: true },
          type: { type: Type.STRING },
          priority: { type: Type.STRING },
          estimatedHours: { type: Type.NUMBER },
        },
        required: ['title', 'subjectCode', 'subjectName', 'dueDate', 'type', 'priority', 'estimatedHours'],
      },
    },
  },
  required: ['documentType', 'subjects', 'attendanceUpdates', 'exams', 'tasks'],
};

function clampNumber(val, min, max, fallback) {
  if (val === null || val === undefined || (typeof val === 'string' && val.trim() === '')) {
    return fallback;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function buildValidYmd(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function inferNearestYear(month, day, now = new Date()) {
  const curYear = now.getFullYear();
  const candidateThisYear = new Date(curYear, month - 1, day);
  if (now.getTime() - candidateThisYear.getTime() > 60 * 24 * 60 * 60 * 1000) {
    return curYear + 1;
  }
  return curYear;
}

function normalizeYmdDate(raw, now = new Date()) {
  if (raw === null || raw === undefined) {
    return { valid: false, value: null, raw: '' };
  }
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'tbd' || trimmed.toLowerCase() === 'n/a') {
    return { valid: false, value: null, raw: '' };
  }

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
  if (isoMatch) {
    const formatted = buildValidYmd(parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10), parseInt(isoMatch[3], 10));
    return formatted ? { valid: true, value: formatted, raw: trimmed } : { valid: false, value: null, raw: trimmed };
  }

  const dmyMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const formatted = buildValidYmd(parseInt(dmyMatch[3], 10), parseInt(dmyMatch[2], 10), parseInt(dmyMatch[1], 10));
    return formatted ? { valid: true, value: formatted, raw: trimmed } : { valid: false, value: null, raw: trimmed };
  }

  const dayMonthYear = /^(\d{1,2})\s+([A-Za-z]+)(?:\s*,?\s*(\d{4}))?$/.exec(trimmed);
  if (dayMonthYear && MONTH_MAP[dayMonthYear[2].toLowerCase()]) {
    const m = MONTH_MAP[dayMonthYear[2].toLowerCase()];
    const d = parseInt(dayMonthYear[1], 10);
    const y = dayMonthYear[3] ? parseInt(dayMonthYear[3], 10) : inferNearestYear(m, d, now);
    const formatted = buildValidYmd(y, m, d);
    return formatted ? { valid: true, value: formatted, raw: trimmed } : { valid: false, value: null, raw: trimmed };
  }

  const monthDayYear = /^([A-Za-z]+)\s+(\d{1,2})(?:\s*,?\s*(\d{4}))?$/.exec(trimmed);
  if (monthDayYear && MONTH_MAP[monthDayYear[1].toLowerCase()]) {
    const m = MONTH_MAP[monthDayYear[1].toLowerCase()];
    const d = parseInt(monthDayYear[2], 10);
    const y = monthDayYear[3] ? parseInt(monthDayYear[3], 10) : inferNearestYear(m, d, now);
    const formatted = buildValidYmd(y, m, d);
    return formatted ? { valid: true, value: formatted, raw: trimmed } : { valid: false, value: null, raw: trimmed };
  }

  return { valid: false, value: null, raw: trimmed };
}

function normalizePriority(raw) {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'CRITICAL' || upper === 'URGENT' || upper === 'HARD' || upper === 'HIGH') {
    return 'HIGH';
  }
  if (upper === 'LOW' || upper === 'EASY' || upper === 'MINOR') {
    return 'LOW';
  }
  return VALID_PRIORITIES.has(upper) ? upper : 'MEDIUM';
}

function normalizeTaskType(raw) {
  const str = String(raw || '').trim();
  const exact = VALID_TASK_TYPES.find((t) => t.toLowerCase() === str.toLowerCase());
  if (exact) return exact;

  const lower = str.toLowerCase();
  if (lower.includes('lab') || lower.includes('practical') || lower.includes('viva')) return 'Lab';
  if (lower.includes('project') || lower.includes('capstone')) return 'Project';
  if (lower.includes('quiz') || lower.includes('mcq')) return 'Quiz';
  if (lower.includes('exam') || lower.includes('test') || lower.includes('prep') || lower.includes('revision')) {
    return 'Exam Preparation';
  }
  if (lower.includes('assign') || lower.includes('homework') || lower.includes('hw')) return 'Assignment';
  return 'Assignment';
}

function normalizeDocumentType(raw, fallbackPayload = {}) {
  const clean = String(raw || '').trim().toLowerCase();
  if (VALID_DOC_TYPES.has(clean)) return clean;
  if (clean.includes('attend')) return 'attendance';
  if (clean.includes('date') || clean.includes('exam')) return 'datesheet';
  if (clean.includes('syllab')) return 'syllabus';
  if (clean.includes('assign') || clean.includes('lab')) return 'assignment';
  if (clean.includes('time') || clean.includes('sched')) return 'timetable';

  if (Array.isArray(fallbackPayload.attendanceUpdates) && fallbackPayload.attendanceUpdates.length > 0) return 'attendance';
  if (Array.isArray(fallbackPayload.exams) && fallbackPayload.exams.length > 0) return 'datesheet';
  if (Array.isArray(fallbackPayload.tasks) && fallbackPayload.tasks.length > 0) return 'assignment';
  if (Array.isArray(fallbackPayload.subjects) && fallbackPayload.subjects.length > 0) return 'syllabus';
  return 'notes';
}

function normalizeSubjectCode(rawCode, fallbackName = '') {
  const cleaned = String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (cleaned) return cleaned.slice(0, 20);

  const initials = String(fallbackName || '')
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .replace(/[^A-Z0-9]/g, '');
  if (initials.length >= 2) return initials.slice(0, 8);

  const stripped = String(fallbackName || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return stripped ? stripped.slice(0, 8) : 'GEN101';
}

function cleanOptionalCode(rawCode) {
  return String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 20);
}

function cleanMetaString(raw, maxLen = 60) {
  return String(raw || '').trim().slice(0, maxLen);
}

function canonicalizeGroupText(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const m = /^group\s+([A-Za-z0-9_-]+(?:\s+[A-Za-z0-9_-]+)*)$/i.exec(clean);
  if (m) {
    const suffix = m[1].trim();
    return `Group ${suffix.length <= 6 ? suffix.toUpperCase() : suffix}`.slice(0, 40);
  }
  return clean.slice(0, 40);
}

function normalizeGroupLabel(rawGroup, rawTitle = '', rawNotes = '') {
  const direct = String(rawGroup || '').trim();
  if (direct) return canonicalizeGroupText(direct);

  const fromTitle = /\((Group\s+[A-Za-z0-9_-]+)\)/i.exec(rawTitle || '') || /\b(Group\s+[A-Za-z0-9_-]+)\b/i.exec(rawTitle || '');
  if (fromTitle) return canonicalizeGroupText(fromTitle[1]);

  const fromNotes = /Group\s*:\s*([^·|\n]+)/i.exec(rawNotes || '');
  if (fromNotes) return canonicalizeGroupText(fromNotes[1]);
  return '';
}

function extractRawSessionText(sessionField = '', notesField = '') {
  const direct = String(sessionField || '').trim();
  if (direct) return direct;
  const match = /Session\s*:\s*([^·|\n]+)/i.exec(notesField || '');
  return match ? match[1].trim() : '';
}

function parseSessionParts(sessionField = '', notesField = '') {
  const raw = extractRawSessionText(sessionField, notesField).toLowerCase();
  if (!raw) {
    return { timeRange: '', slotNum: '', textNorm: '' };
  }
  const tm = raw.match(/(\d{1,2}[:.]\d{2}\s*(?:am|pm)?\s*[-–to]+\s*\d{1,2}[:.]\d{2}\s*(?:am|pm)?)/i);
  const timeRange = tm ? tm[1].replace(/\s+/g, '').replace(/\b0(\d[:.])/g, '$1').toLowerCase() : '';
  const sn = raw.match(/session\s*(\d+)/i);
  const slotNum = sn ? `session_${sn[1]}` : '';
  const textNorm = raw.replace(/\s+/g, ' ');
  return { timeRange, slotNum, textNorm };
}

function areExamSessionsEquivalent(sessionA, notesA, sessionB, notesB) {
  const a = parseSessionParts(sessionA, notesA);
  const b = parseSessionParts(sessionB, notesB);
  if (a.timeRange && b.timeRange) return a.timeRange === b.timeRange;
  if (a.slotNum && b.slotNum) return a.slotNum === b.slotNum;
  return a.textNorm === b.textNorm;
}

function normalizeTaskTitle(title) {
  return String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeMimeType(rawMime, originalName = '') {
  const mime = String(rawMime || '').trim().toLowerCase();
  const ext = String(originalName || '').toLowerCase();
  if (mime === 'image/jpg' || mime === 'image/pjpeg') return 'image/jpeg';
  if (mime === 'image/x-png') return 'image/png';
  if (
    mime === 'application/pdf' ||
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    mime === 'image/heic' ||
    mime === 'image/heif'
  ) {
    return mime;
  }
  if (ext.endsWith('.pdf')) return 'application/pdf';
  if (ext.endsWith('.png')) return 'image/png';
  if (ext.endsWith('.jpg') || ext.endsWith('.jpeg')) return 'image/jpeg';
  if (ext.endsWith('.webp')) return 'image/webp';
  if (ext.endsWith('.heic')) return 'image/heic';
  if (ext.endsWith('.heif')) return 'image/heif';
  return mime || 'application/pdf';
}

function extractCompleteObjectsFromArrayKey(text, key) {
  const keyRegex = new RegExp(`"${key}"\\s*:\\s*\\[`);
  const match = keyRegex.exec(text);
  if (!match) return [];

  const startIdx = match.index + match[0].length;
  const recovered = [];
  let inString = false;
  let escapeNext = false;
  let depth = 0;
  let objStart = -1;

  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];

    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const objSlice = text.slice(objStart, i + 1);
          try {
            const parsedObj = JSON.parse(objSlice);
            if (parsedObj && typeof parsedObj === 'object') {
              recovered.push(parsedObj);
            }
          } catch {
            // Skip malformed object slice
          }
          objStart = -1;
        }
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  return recovered;
}

function extractTopLevelStringField(text, key) {
  const m = new RegExp(`"${key}"\\s*:\\s*"([^"\\\\]{1,40})"`).exec(text);
  return m ? m[1] : '';
}

function safeParseGeminiJSON(rawText) {
  let cleaned = String(rawText || '').trim();
  if (!cleaned) {
    return { ok: false, data: null, recovered: false, error: 'Empty response text from Gemini.' };
  }

  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  const firstBrace = cleaned.indexOf('{');
  if (firstBrace === -1) {
    return { ok: false, data: null, recovered: false, error: 'No JSON object found in Gemini output.' };
  }

  const lastBrace = cleaned.lastIndexOf('}');
  const jsonCandidate = lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned.slice(firstBrace);

  try {
    const parsed = JSON.parse(jsonCandidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        ok: true,
        data: {
          documentType: parsed.documentType || '',
          subjects: Array.isArray(parsed.subjects) ? parsed.subjects : [],
          attendanceUpdates: Array.isArray(parsed.attendanceUpdates) ? parsed.attendanceUpdates : [],
          exams: Array.isArray(parsed.exams) ? parsed.exams : [],
          tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        },
        recovered: false,
      };
    }
  } catch {
    // Fall through to truncation recovery
  }

  const fromText = cleaned.slice(firstBrace);
  const documentType = extractTopLevelStringField(fromText, 'documentType');
  const subjects = extractCompleteObjectsFromArrayKey(fromText, 'subjects');
  const attendanceUpdates = extractCompleteObjectsFromArrayKey(fromText, 'attendanceUpdates');
  const exams = extractCompleteObjectsFromArrayKey(fromText, 'exams');
  const tasks = extractCompleteObjectsFromArrayKey(fromText, 'tasks');

  const hasAnyKey = /"(documentType|subjects|attendanceUpdates|exams|tasks)"\s*:/.test(fromText);
  if (hasAnyKey && (subjects.length > 0 || attendanceUpdates.length > 0 || exams.length > 0 || tasks.length > 0)) {
    return {
      ok: true,
      data: { documentType, subjects, attendanceUpdates, exams, tasks },
      recovered: true,
    };
  }

  return {
    ok: false,
    data: null,
    recovered: false,
    error: 'Could not recover structured JSON arrays from Gemini response.',
  };
}

function mergeCombinedTokens(existingStr, incomingStr, maxLen = 200) {
  const parts = new Map();
  for (const src of [existingStr, incomingStr]) {
    String(src || '')
      .split(/[\/,&]+/)
      .map((s) => s.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
      .forEach((tok) => {
        const key = tok.toLowerCase();
        if (!parts.has(key)) parts.set(key, tok);
      });
  }
  return Array.from(parts.values()).join(' / ').slice(0, maxLen);
}

/**
 * Validates and sanitizes raw Gemini extraction JSON so missing optional fields
 * receive clean defaults and unscheduled/invalid dates stay null cleanly.
 */
function sanitizeExtractedData(raw, now = new Date()) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const warnings = [];

  const subjectMap = new Map();
  const rawSubjects = Array.isArray(obj.subjects) ? obj.subjects : [];
  for (const s of rawSubjects) {
    if (!s || typeof s !== 'object') continue;
    const name = String(s.name || s.subjectName || '').trim();
    const code = cleanOptionalCode(s.code || s.subjectCode);
    if (!name && !code) continue;

    const dedupKey = code ? `code:${code}` : `name:${name.toLowerCase()}`;
    const incomingBranch = cleanMetaString(s.branch, 200);
    const incomingSemester = cleanMetaString(s.semester, 60);

    if (subjectMap.has(dedupKey)) {
      const existing = subjectMap.get(dedupKey);
      existing.branch = mergeCombinedTokens(existing.branch, incomingBranch, 200);
      existing.semester = mergeCombinedTokens(existing.semester, incomingSemester, 60);
      continue;
    }

    subjectMap.set(dedupKey, {
      code,
      name: (name || code).slice(0, 120),
      branch: incomingBranch,
      semester: incomingSemester,
      credits: Math.round(clampNumber(s.credits, 1, 6, 3)),
      targetAttendance: clampNumber(s.targetAttendance ?? s.attendanceThreshold, 0, 100, 75),
    });
  }

  const attendanceMap = new Map();
  const rawAttendance = Array.isArray(obj.attendanceUpdates) ? obj.attendanceUpdates : [];
  for (const a of rawAttendance) {
    if (!a || typeof a !== 'object') continue;
    const subjectName = String(a.subjectName || a.name || '').trim();
    const subjectCode = cleanOptionalCode(a.subjectCode || a.code);
    if (!subjectName && !subjectCode) continue;

    const totalClasses = Math.round(clampNumber(a.totalClasses ?? a.conducted ?? a.total, 0, 10000, -1));
    let attendedClasses = Math.round(clampNumber(a.attendedClasses ?? a.attended, 0, 10000, -1));
    if (totalClasses < 0 || attendedClasses < 0) continue;

    if (attendedClasses > totalClasses) {
      warnings.push(
        `Attendance for "${subjectName || subjectCode}" showed attended (${attendedClasses}) > total (${totalClasses}); clamped to ${totalClasses}.`
      );
      attendedClasses = totalClasses;
    }

    const dedupKey = subjectCode ? `code:${subjectCode}` : `name:${subjectName.toLowerCase()}`;
    if (attendanceMap.has(dedupKey)) continue;

    attendanceMap.set(dedupKey, {
      subjectCode,
      subjectName: (subjectName || subjectCode).slice(0, 120),
      branch: cleanMetaString(a.branch, 200),
      semester: cleanMetaString(a.semester, 60),
      attendedClasses,
      totalClasses,
    });
  }

  const rawExams = Array.isArray(obj.exams) ? obj.exams : [];
  const exams = [];
  for (const e of rawExams) {
    if (!e || typeof e !== 'object') continue;
    const title = String(e.title || e.name || '').trim();
    if (!title) continue;

    const subjectName = String(e.subjectName || '').trim();
    const subjectCode = cleanOptionalCode(e.subjectCode);
    const parsedDate = normalizeYmdDate(e.date || e.examDate, now);

    if (!parsedDate.valid && parsedDate.raw) {
      warnings.push(
        `Exam "${title}" has an unparseable date ("${parsedDate.raw}"); fill in YYYY-MM-DD before importing.`
      );
    }

    exams.push({
      title: title.slice(0, 160),
      subjectCode,
      subjectName: subjectName || subjectCode,
      branch: cleanMetaString(e.branch, 200),
      semester: cleanMetaString(e.semester, 60),
      group: normalizeGroupLabel(e.group, title, e.notes),
      session: cleanMetaString(e.session, 80),
      date: parsedDate.value,
      dateValid: parsedDate.valid,
      flagReason: parsedDate.valid ? '' : 'Missing or invalid date (set YYYY-MM-DD)',
      totalMarks: Math.round(clampNumber(e.totalMarks, 1, 1000, 100)),
      priority: normalizePriority(e.priority),
    });
  }

  const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : [];
  const tasks = [];
  for (const t of rawTasks) {
    if (!t || typeof t !== 'object') continue;
    const title = String(t.title || t.name || '').trim();
    if (!title) continue;

    const subjectName = String(t.subjectName || '').trim();
    const subjectCode = cleanOptionalCode(t.subjectCode);
    const parsedDue = normalizeYmdDate(t.dueDate || t.deadline, now);

    if (!parsedDue.valid && parsedDue.raw) {
      warnings.push(
        `Task "${title}" has an unparseable due date ("${parsedDue.raw}"); fill in YYYY-MM-DD before importing.`
      );
    }

    tasks.push({
      title: title.slice(0, 200),
      subjectCode,
      subjectName: subjectName || subjectCode || '',
      branch: cleanMetaString(t.branch, 200),
      semester: cleanMetaString(t.semester, 60),
      dueDate: parsedDue.value,
      dueDateValid: parsedDue.valid,
      flagReason: parsedDue.valid ? '' : 'Missing or invalid due date (set YYYY-MM-DD)',
      type: normalizeTaskType(t.type),
      priority: normalizePriority(t.priority),
      estimatedHours: clampNumber(t.estimatedHours, 0.5, 100, 2),
    });
  }

  const unscheduledExams = exams.filter((e) => !e.dateValid && !warnings.some((w) => w.includes(e.title))).length;
  const unscheduledTasks = tasks.filter((t) => !t.dueDateValid && !warnings.some((w) => w.includes(t.title))).length;
  if (unscheduledExams > 0 || unscheduledTasks > 0) {
    warnings.push(
      `${unscheduledExams + unscheduledTasks} extracted item(s) have no date listed — fill in dates inline before importing, or uncheck unscheduled rows.`
    );
  }

  const subjects = Array.from(subjectMap.values());
  const attendanceUpdates = Array.from(attendanceMap.values());
  const documentType = normalizeDocumentType(obj.documentType, {
    subjects,
    attendanceUpdates,
    exams,
    tasks,
  });

  return {
    documentType,
    subjects,
    attendanceUpdates,
    exams,
    tasks,
    warnings,
  };
}

function buildParserPrompt(now = new Date(), focusFilter = '') {
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const cleanFocus = String(focusFilter || '').trim().slice(0, 160);

  const lines = [
    'You are CampusFlow AI Academic Scanner.',
    `Today's reference date is ${todayYmd}.`,
    'Inspect the uploaded academic photo, screenshot, or multi-page PDF across all pages from Page 1 through the last page.',
    'Always return a single valid JSON object matching { "documentType": "...", "subjects": [], "attendanceUpdates": [], "exams": [], "tasks": [] }.',
    'CONCISENESS RULE: Keep exam titles ultra-concise (e.g., "End Term", "Mid Term", or "Practical" — do NOT repeat the full course name or group inside title; put the course name in subjectName and batch group in group) so 50+ rows across 5+ pages fit cleanly without hitting token limits.',
    'Extraction rules:',
    '0. documentType: Classify strictly as "datesheet", "attendance", "syllabus", "assignment", "timetable", or "notes".',
    '1. subjects: Unique courses as { code, name, branch, semester, credits, targetAttendance }. Deduplicate by code (or lowercase name if code absent; leave code as "" if absent). Preserve ALL applicable branches separated by " / " (e.g., "CSE-AIML / UCA Specialization / iOS Specialization"), and semester when shown (e.g., "5 SEM"). Default credits = 3, targetAttendance = 75.',
    '2. attendanceUpdates: When an ERP/Chalkpad/UMS attendance screenshot shows delivered/total vs attended counts per subject, extract { subjectCode, subjectName, branch, semester, attendedClasses, totalClasses }. Return [] if absent.',
    '3. exams: Extract every test, mid-term, end-term, or practical across all pages as { title, subjectCode, subjectName, branch, semester, group, session, date, totalMarks, priority }. Put concise type in title ("End Term"), separate batch/section group into group (e.g., "Group DS", "Group HS", "Group DS-1", else ""), put slot/time into session (e.g., "Session 1 (09:30 am - 11:30 am)" or "Morning"), and preserve ALL applicable branches separated by " / ". Default totalMarks = 100, priority = "High".',
    '4. tasks: Extract assignments, labs, projects, or syllabus milestones as { title, subjectCode, subjectName, branch, semester, dueDate, type, priority, estimatedHours }. Allowed type: "Assignment", "Lab", "Project", "Quiz", "Exam Preparation", "Other". Allowed priority: "High", "Medium", "Low".',
    `5. Dates: Normalize every date strictly to "YYYY-MM-DD" relative to ${todayYmd} (infer nearest upcoming year if omitted). Set date/dueDate to null if unscheduled.`,
    '6. Return [] for categories not present in the document.',
  ];

  if (cleanFocus) {
    lines.push(
      `7. STRICT COHORT / FOCUS FILTER: Extract ONLY entries matching "${cleanFocus}" (including combined specialization rows that include "${cleanFocus}", e.g., "CSE-AIML / UCA Specialization / iOS Specialization" when filtering for CSE-AIML). Omit unrelated branches/cohorts so the JSON stays fast and compact.`
    );
  }

  return lines.join('\n');
}

function mapDocumentGeminiError(error, modelName = getModelName()) {
  const msg = String(error?.message || '');
  const status = Number(error?.status || error?.statusCode) || 500;
  const details = error?.errorDetails || error?.response?.data || error?.cause?.message || undefined;

  console.error('[DocumentParser] Gemini API failure:', {
    model: modelName,
    status,
    code: error?.code || undefined,
    message: msg,
    details,
  });

  if (status === 404 || status === 401 || status === 403 || status === 429 || status === 503 ||
      msg.includes('NOT_FOUND') || msg.includes('API_KEY_INVALID') || msg.includes('RESOURCE_EXHAUSTED') ||
      msg.includes('UNAVAILABLE') || msg.includes('high demand')) {
    return mapGeminiError(error, modelName);
  }

  const concise = msg.replace(/\s+/g, ' ').trim().slice(0, 220);
  if (status >= 400 && status < 500) {
    const err = new Error(concise ? `Gemini rejected this document: ${concise}` : 'Gemini could not process this file format or content.');
    err.statusCode = 400;
    err.code = 'AI_DOCUMENT_REJECTED';
    return err;
  }

  const err = new Error(concise ? `Gemini service error (${status}): ${concise}` : 'Gemini document parsing failed due to an upstream error.');
  err.statusCode = 502;
  err.code = 'AI_UPSTREAM_ERROR';
  return err;
}

async function callParserGeminiWithFallback({ ai, modelName, contents, systemInstruction }) {
  const candidates = Array.from(
    new Set([modelName, !process.env.GEMINI_MODEL ? FALLBACK_MODEL : null, 'gemini-2.5-flash'].filter(Boolean))
  );

  let lastError;
  for (let i = 0; i < candidates.length; i += 1) {
    const activeModel = candidates[i];
    try {
      const response = await ai.models.generateContent({
        model: activeModel,
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: EXTRACTION_RESPONSE_SCHEMA,
          temperature: 0.1,
          maxOutputTokens: MAX_SCANNER_OUTPUT_TOKENS,
        },
      });
      return { response, activeModel };
    } catch (err) {
      lastError = err;
      const status = Number(err?.status || err?.statusCode) || 500;
      const msg = String(err?.message || '');
      console.warn('[DocumentParser] Candidate model error:', {
        model: activeModel,
        status,
        message: msg.slice(0, 300),
      });
      const shouldRetry =
        status === 503 ||
        status === 404 ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        msg.includes('NOT_FOUND');
      if (shouldRetry && i < candidates.length - 1) {
        continue;
      }
      throw { err, activeModel };
    }
  }
  throw { err: lastError, activeModel: modelName };
}

async function parseDocument({ file, focusFilter = '', now = new Date() }, { aiClient = null } = {}) {
  if (!file || !file.buffer) {
    const err = new Error('No document file buffer provided.');
    err.statusCode = 400;
    throw err;
  }

  const apiKey = getApiKey();
  if (!aiClient && !apiKey) {
    const err = new Error(
      'AI Assistant is not configured yet. Add a valid GEMINI_API_KEY in server/.env and restart the backend server to enable document scanning.'
    );
    err.statusCode = 503;
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  const ai = aiClient || new GoogleGenAI({ apiKey });
  const initialModel = getModelName();
  const cleanFocus = String(focusFilter || '').trim().slice(0, 160);
  const prompt = buildParserPrompt(now, cleanFocus);
  const mimeType = normalizeMimeType(file.mimetype, file.originalname);

  const userInstruction = cleanFocus
    ? `Scan this document and extract ONLY subjects, attendanceUpdates, exams, and tasks matching "${cleanFocus}" into concise valid JSON.`
    : 'Scan all pages of this document and extract documentType, subjects, attendanceUpdates, exams, and tasks into concise valid JSON.';

  const contents = [
    {
      role: 'user',
      parts: [
        {
          inlineData: {
            mimeType,
            data: file.buffer.toString('base64'),
          },
        },
        {
          text: userInstruction,
        },
      ],
    },
  ];

  let response;
  let usedModel = initialModel;
  try {
    const result = await callParserGeminiWithFallback({
      ai,
      modelName: initialModel,
      contents,
      systemInstruction: prompt,
    });
    response = result.response;
    usedModel = result.activeModel;
  } catch (caught) {
    const underlying = caught?.err || caught;
    const failedModel = caught?.activeModel || usedModel;
    throw mapDocumentGeminiError(underlying, failedModel);
  }

  const finishReason = response?.candidates?.[0]?.finishReason || null;
  const rawText = String(response?.text || '');
  const parsedResult = safeParseGeminiJSON(rawText);

  if (!parsedResult.ok) {
    console.error('[DocumentParser] Failed parsing Gemini JSON output:', {
      model: usedModel,
      mimeType,
      finishReason,
      error: parsedResult.error,
      rawTextPreview: rawText.slice(0, 500),
    });
    const err = new Error(
      `Could not extract valid schedule JSON from "${file.originalname || 'document'}" (${parsedResult.error}).`
    );
    err.statusCode = 422;
    err.code = 'AI_PARSE_INVALID_JSON';
    throw err;
  }

  const sanitized = sanitizeExtractedData(parsedResult.data, now);
  if (parsedResult.recovered || finishReason === 'MAX_TOKENS') {
    console.warn('[DocumentParser] Recovered structured items from truncated Gemini response:', {
      model: usedModel,
      finishReason,
      subjects: sanitized.subjects.length,
      attendanceUpdates: sanitized.attendanceUpdates.length,
      exams: sanitized.exams.length,
      tasks: sanitized.tasks.length,
      rawLength: rawText.length,
    });
    sanitized.warnings.unshift(
      'This large document hit the model output boundary; all complete extracted entries were recovered automatically.'
    );
  }

  return {
    ...sanitized,
    truncated: Boolean(parsedResult.recovered || finishReason === 'MAX_TOKENS'),
    model: usedModel,
    fileName: file.originalname || 'document',
    mimeType,
  };
}

function mapPriorityToTaskMeta(priority) {
  const p = normalizePriority(priority);
  if (p === 'HIGH') return { academicWeight: 'High', difficulty: 'Hard' };
  if (p === 'LOW') return { academicWeight: 'Low', difficulty: 'Easy' };
  return { academicWeight: 'Medium', difficulty: 'Medium' };
}

function mapPriorityToExamDifficulty(priority) {
  const p = normalizePriority(priority);
  if (p === 'HIGH') return 'Hard';
  if (p === 'LOW') return 'Easy';
  return 'Medium';
}

function tokenizeSubjectName(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function findFuzzySubjectMatch(subjectName, subjectsList) {
  const targetTokens = tokenizeSubjectName(subjectName);
  if (targetTokens.length === 0) return null;
  const targetJoined = targetTokens.join(' ');
  const qualifiers = new Set(['lab', 'practical', 'viva', 'project', 'i', 'ii', 'iii', 'iv', '1', '2', '3']);

  let best = null;
  let bestScore = 0;

  for (const subj of subjectsList) {
    const subjTokens = tokenizeSubjectName(subj.name);
    if (subjTokens.length === 0) continue;
    const subjJoined = subjTokens.join(' ');

    const tQuals = targetTokens.filter((w) => qualifiers.has(w)).sort().join(',');
    const sQuals = subjTokens.filter((w) => qualifiers.has(w)).sort().join(',');
    if (tQuals !== sQuals) continue;

    if (
      targetJoined.length >= 5 &&
      subjJoined.length >= 5 &&
      (subjJoined.includes(targetJoined) || targetJoined.includes(subjJoined))
    ) {
      return subj;
    }

    let matched = 0;
    for (const tw of targetTokens) {
      if (subjTokens.some((sw) => sw === tw || (tw.length >= 4 && sw.length >= 4 && (sw.startsWith(tw) || tw.startsWith(sw))))) {
        matched += 1;
      }
    }
    const overlapScore = matched / Math.max(targetTokens.length, subjTokens.length);
    if (overlapScore >= 0.7 && overlapScore > bestScore) {
      bestScore = overlapScore;
      best = subj;
    }
  }

  return best;
}

/**
 * Performs strict zero-duplicate upserts for Subjects, Attendance Updates, Exams, and Tasks.
 */
async function importExtractedItems({ userId, subjects = [], attendanceUpdates = [], exams = [], tasks = [] }) {
  if (!userId) {
    const err = new Error('User authentication is required to import items.');
    err.statusCode = 401;
    throw err;
  }

  const cleanSubjects = Array.isArray(subjects) ? subjects : [];
  const cleanAttendance = Array.isArray(attendanceUpdates) ? attendanceUpdates : [];
  const cleanExams = Array.isArray(exams) ? exams : [];
  const cleanTasks = Array.isArray(tasks) ? tasks : [];

  if (
    cleanSubjects.length === 0 &&
    cleanAttendance.length === 0 &&
    cleanExams.length === 0 &&
    cleanTasks.length === 0
  ) {
    const err = new Error('Select at least one subject, attendance update, exam, or task to import.');
    err.statusCode = 400;
    throw err;
  }

  const existingSubjects = await Subject.find({ user: userId });
  const byCode = new Map();
  const byName = new Map();

  for (const s of existingSubjects) {
    const codeKey = String(s.code || '').trim().toUpperCase();
    const nameKey = String(s.name || '').trim().toLowerCase();
    if (codeKey && (!byCode.has(codeKey) || s.isActive)) {
      byCode.set(codeKey, s);
    }
    if (nameKey && (!byName.has(nameKey) || s.isActive)) {
      byName.set(nameKey, s);
    }
  }

  let subjectsCreated = 0;
  let subjectsUpdated = 0;
  let attendanceUpdated = 0;
  let examsCreated = 0;
  let examsUpdated = 0;
  let tasksCreated = 0;
  let tasksUpdated = 0;

  const importedSubjects = [];
  const importedAttendance = [];
  const importedExams = [];
  const importedTasks = [];
  const skippedItems = [];

  const trackSubject = (subjDoc) => {
    const idx = existingSubjects.findIndex((s) => String(s._id) === String(subjDoc._id));
    if (idx === -1) existingSubjects.push(subjDoc);
    else existingSubjects[idx] = subjDoc;
    if (subjDoc.code) byCode.set(subjDoc.code.trim().toUpperCase(), subjDoc);
    if (subjDoc.name) byName.set(subjDoc.name.trim().toLowerCase(), subjDoc);
  };

  const upsertSubject = async ({ name, code, credits, targetAttendance }) => {
    const trimmedName = String(name || '').trim();
    const normCode = normalizeSubjectCode(code, trimmedName);
    if (!trimmedName && !normCode) return null;

    const nameKey = trimmedName.toLowerCase();
    const existing =
      (normCode && byCode.get(normCode)) ||
      (nameKey && byName.get(nameKey)) ||
      (trimmedName ? findFuzzySubjectMatch(trimmedName, existingSubjects) : null);
    const safeCredits = Math.round(clampNumber(credits, 1, 6, 3));
    const safeThreshold = clampNumber(targetAttendance, 0, 100, 75);

    if (existing) {
      let changed = false;
      if (!existing.isActive) {
        existing.isActive = true;
        changed = true;
      }
      if (trimmedName && existing.name !== trimmedName) {
        existing.name = trimmedName;
        changed = true;
      }
      if (credits !== undefined && existing.credits !== safeCredits) {
        existing.credits = safeCredits;
        changed = true;
      }
      if (targetAttendance !== undefined && existing.attendanceThreshold !== safeThreshold) {
        existing.attendanceThreshold = safeThreshold;
        changed = true;
      }
      if (changed) {
        await existing.save();
        subjectsUpdated += 1;
      }
      trackSubject(existing);
      return existing;
    }

    const created = await Subject.create({
      user: userId,
      name: trimmedName || normCode,
      code: normCode,
      credits: safeCredits,
      attendanceThreshold: safeThreshold,
      targetMarks: 75,
    });
    subjectsCreated += 1;
    trackSubject(created);
    return created;
  };

  for (const s of cleanSubjects) {
    if (!s || typeof s !== 'object') continue;
    const subjName = String(s.name || '').trim();
    const subjCode = String(s.code || '').trim();
    if (!subjName && !subjCode) {
      skippedItems.push({ kind: 'subject', title: '(Unnamed)', reason: 'Missing subject name and code' });
      continue;
    }
    const saved = await upsertSubject({
      name: subjName || subjCode,
      code: subjCode,
      credits: s.credits,
      targetAttendance: s.targetAttendance,
    });
    if (saved) importedSubjects.push(saved);
  }

  const resolveSubject = async ({ subjectCode, subjectName, autoCreateIfMissing = false, fallbackLabel = '' }) => {
    const codeKey = cleanOptionalCode(subjectCode);
    const nameKey = String(subjectName || '').trim().toLowerCase();

    if (codeKey && byCode.has(codeKey)) {
      const existing = byCode.get(codeKey);
      if (!existing.isActive) {
        existing.isActive = true;
        await existing.save();
      }
      return existing;
    }
    if (nameKey && byName.has(nameKey)) {
      const existing = byName.get(nameKey);
      if (!existing.isActive) {
        existing.isActive = true;
        await existing.save();
      }
      return existing;
    }
    if (subjectName) {
      const fuzzy = findFuzzySubjectMatch(subjectName, existingSubjects);
      if (fuzzy) {
        if (!fuzzy.isActive) {
          fuzzy.isActive = true;
          await fuzzy.save();
        }
        return fuzzy;
      }
    }
    if (autoCreateIfMissing) {
      return upsertSubject({
        name: String(subjectName || '').trim() || codeKey || fallbackLabel || 'General Course',
        code: codeKey || undefined,
        credits: 3,
        targetAttendance: 75,
      });
    }
    return null;
  };

  for (const a of cleanAttendance) {
    if (!a || typeof a !== 'object') continue;
    const subjName = String(a.subjectName || a.name || '').trim();
    const subjCode = String(a.subjectCode || a.code || '').trim();
    if (!subjName && !subjCode) {
      skippedItems.push({ kind: 'attendance', title: '(Unnamed Subject)', reason: 'Missing subject code and name' });
      continue;
    }

    const total = Math.round(clampNumber(a.totalClasses, 0, 10000, -1));
    const attended = Math.round(clampNumber(a.attendedClasses, 0, 10000, -1));
    if (total < 0 || attended < 0) {
      skippedItems.push({ kind: 'attendance', title: subjName || subjCode, reason: 'Invalid attended/total class counts' });
      continue;
    }

    const safeTotal = total;
    const safeAttended = Math.min(attended, safeTotal);

    const subj = await resolveSubject({
      subjectCode: subjCode,
      subjectName: subjName,
      autoCreateIfMissing: true,
      fallbackLabel: subjName || subjCode,
    });

    subj.totalClasses = safeTotal;
    subj.attendedClasses = safeAttended;
    subj.isActive = true;
    await subj.save();
    trackSubject(subj);
    attendanceUpdated += 1;
    importedAttendance.push(subj);
  }

  // Track existing exams per user in memory to avoid repeating DB scans per row
  const userExams = await Exam.find({ user: userId });

  for (const e of cleanExams) {
    if (!e || typeof e !== 'object') continue;
    const title = String(e.title || e.name || '').trim();
    if (!title) {
      skippedItems.push({ kind: 'exam', title: '(Untitled Exam)', reason: 'Missing exam title' });
      continue;
    }
    const parsedDate = normalizeYmdDate(e.date || e.examDate);
    if (!parsedDate.valid) {
      skippedItems.push({ kind: 'exam', title, reason: 'Invalid or missing exam date (expected YYYY-MM-DD)' });
      continue;
    }

    const subj = await resolveSubject({
      subjectCode: e.subjectCode,
      subjectName: e.subjectName,
      autoCreateIfMissing: true,
      fallbackLabel: title,
    });

    const cleanSession = cleanMetaString(e.session, 80);
    const cleanGroup = normalizeGroupLabel(e.group, title, e.notes);
    const notesParts = [];
    if (e.branch) notesParts.push(`Branch: ${String(e.branch).trim()}`);
    if (e.semester) notesParts.push(`Sem: ${String(e.semester).trim()}`);
    if (cleanGroup) notesParts.push(`Group: ${cleanGroup}`);
    if (cleanSession) notesParts.push(`Session: ${cleanSession}`);

    const examDateUtc = new Date(`${parsedDate.value}T00:00:00.000Z`);
    const updateDoc = {
      name: title.slice(0, 160),
      date: examDateUtc,
      totalMarks: Math.round(clampNumber(e.totalMarks, 1, 1000, 100)),
      difficulty: mapPriorityToExamDifficulty(e.priority),
      session: cleanSession,
      group: cleanGroup,
      notes: notesParts.join(' · '),
      status: 'Upcoming',
    };

    const existingExam = userExams.find((ex) => {
      if (String(ex.subject) !== String(subj._id)) return false;
      const exYmd = new Date(ex.date).toISOString().slice(0, 10);
      if (exYmd !== parsedDate.value) return false;
      return areExamSessionsEquivalent(cleanSession, '', ex.session, ex.notes);
    });

    if (existingExam) {
      const updated = await Exam.findOneAndUpdate(
        { _id: existingExam._id, user: userId },
        { $set: updateDoc },
        { new: true, runValidators: true }
      );
      if (updated) {
        const idx = userExams.findIndex((x) => String(x._id) === String(updated._id));
        if (idx !== -1) userExams[idx] = updated;
        examsUpdated += 1;
        importedExams.push(updated);
      }
    } else {
      const created = await Exam.create({
        user: userId,
        subject: subj._id,
        ...updateDoc,
      });
      userExams.push(created);
      examsCreated += 1;
      importedExams.push(created);
    }
  }

  const userTasks = await Task.find({ user: userId });

  for (const t of cleanTasks) {
    if (!t || typeof t !== 'object') continue;
    const title = String(t.title || t.name || '').trim();
    if (!title) {
      skippedItems.push({ kind: 'task', title: '(Untitled Task)', reason: 'Missing task title' });
      continue;
    }
    const parsedDue = normalizeYmdDate(t.dueDate || t.deadline);
    if (!parsedDue.valid) {
      skippedItems.push({ kind: 'task', title, reason: 'Invalid or missing due date (expected YYYY-MM-DD)' });
      continue;
    }

    const subj = await resolveSubject({
      subjectCode: t.subjectCode,
      subjectName: t.subjectName,
      autoCreateIfMissing: false,
    });

    const meta = mapPriorityToTaskMeta(t.priority);
    const deadlineUtc = new Date(`${parsedDue.value}T00:00:00.000Z`);
    const targetSubjId = subj ? String(subj._id) : '';
    const normTitle = normalizeTaskTitle(title);

    const taskFields = {
      user: userId,
      subject: subj ? subj._id : null,
      title: title.slice(0, 200),
      type: normalizeTaskType(t.type),
      deadline: deadlineUtc,
      estimatedHours: clampNumber(t.estimatedHours, 0.5, 100, 2),
      academicWeight: meta.academicWeight,
      difficulty: meta.difficulty,
    };

    const priority = calculateTaskPriority(taskFields);
    taskFields.priorityScore = priority.priorityScore;
    taskFields.priorityLevel = priority.priorityLevel;
    taskFields.priorityExplanation = priority.priorityExplanation;

    const existingTask = userTasks.find((ut) => {
      const utSubj = ut.subject ? String(ut.subject) : '';
      if (utSubj !== targetSubjId) return false;
      if (normalizeTaskTitle(ut.title) !== normTitle) return false;
      const utYmd = new Date(ut.deadline).toISOString().slice(0, 10);
      return utYmd === parsedDue.value;
    });

    if (existingTask) {
      const updatedTask = await Task.findOneAndUpdate(
        { _id: existingTask._id, user: userId },
        {
          $set: {
            title: taskFields.title,
            type: taskFields.type,
            deadline: taskFields.deadline,
            estimatedHours: taskFields.estimatedHours,
            academicWeight: taskFields.academicWeight,
            difficulty: taskFields.difficulty,
            priorityScore: taskFields.priorityScore,
            priorityLevel: taskFields.priorityLevel,
            priorityExplanation: taskFields.priorityExplanation,
          },
        },
        { new: true, runValidators: true }
      );
      if (updatedTask) {
        const idx = userTasks.findIndex((x) => String(x._id) === String(updatedTask._id));
        if (idx !== -1) userTasks[idx] = updatedTask;
        tasksUpdated += 1;
        importedTasks.push(updatedTask);
      }
    } else {
      const createdTask = await Task.create({
        ...taskFields,
        status: 'Pending',
      });
      userTasks.push(createdTask);
      tasksCreated += 1;
      importedTasks.push(createdTask);
    }
  }

  return {
    summary: {
      subjectsCreated,
      subjectsUpdated,
      attendanceUpdated,
      examsCreated,
      examsUpdated,
      tasksCreated,
      tasksUpdated,
      skippedCount: skippedItems.length,
    },
    skippedItems,
    subjects: importedSubjects,
    attendanceUpdates: importedAttendance,
    exams: importedExams,
    tasks: importedTasks,
  };
}

module.exports = {
  MAX_SCANNER_OUTPUT_TOKENS,
  EXTRACTION_RESPONSE_SCHEMA,
  normalizeYmdDate,
  parseSessionParts,
  areExamSessionsEquivalent,
  safeParseGeminiJSON,
  sanitizeExtractedData,
  findFuzzySubjectMatch,
  parseDocument,
  importExtractedItems,
};

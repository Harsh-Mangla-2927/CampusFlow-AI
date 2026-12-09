/**
 * AI Chat Service — CampusFlow AI
 *
 * Powers the conversational assistant via Google Gemini (@google/genai, gemini-2.5-flash).
 * Features:
 *  - Grounded system prompt reflecting CampusFlow AI pages, formulas, and workflows
 *  - Read-only academic intelligence tools (dashboard health, tasks, exams, attendance math)
 *  - Safe additive task creation & completion tools
 *  - Explicit confirmation gate before any destructive action (e.g. deleting a task)
 *  - Graceful handling when GEMINI_API_KEY is absent
 */

'use strict';

const mongoose = require('mongoose');
const { GoogleGenAI, Type, createPartFromFunctionResponse } = require('@google/genai');

const Subject = require('../models/Subject');
const Task = require('../models/Task');
const Exam = require('../models/Exam');
const StudyPlan = require('../models/StudyPlan');
const { calculatePriorities, calculateTaskPriority } = require('./priorityEngine');
const { computeAllRisks } = require('./riskEngine');
const { detectConflicts } = require('./conflictEngine');
const { computeAcademicHealth } = require('./analyticsEngine');
const { generateRecommendations } = require('./recommendationEngine');
const {
  calculatePercentage,
  determineStanding,
  calculateClassesToAttend,
  calculateClassesCanMiss,
} = require('../utils/attendanceCalculations');

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.5-flash';
const MAX_MESSAGE_LENGTH = 2000;
const MAX_MESSAGES_IN_REQUEST = 30;
const MAX_HISTORY_TURNS = 20;
const MAX_TOOL_ITERATIONS = 5;

const ALLOWED_PAGES = {
  dashboard: { page: 'dashboard', label: 'Dashboard', path: '/dashboard', authRequired: true },
  subjects: { page: 'subjects', label: 'Subjects', path: '/subjects', authRequired: true },
  tasks: { page: 'tasks', label: 'Tasks', path: '/tasks', authRequired: true },
  exams: { page: 'exams', label: 'Exams', path: '/exams', authRequired: true },
  records: { page: 'records', label: 'Academic Records & Attendance', path: '/academic-records', authRequired: true },
  planner: { page: 'planner', label: 'Study Planner', path: '/planner', authRequired: true },
  analytics: { page: 'analytics', label: 'Analytics', path: '/analytics', authRequired: true },
  recommendations: { page: 'recommendations', label: 'Recommendations', path: '/recommendations', authRequired: true },
  profile: { page: 'profile', label: 'Profile & Settings', path: '/profile', authRequired: true },
  landing: { page: 'landing', label: 'Home', path: '/', authRequired: false },
  login: { page: 'login', label: 'Sign In', path: '/login', authRequired: false },
  register: { page: 'register', label: 'Register', path: '/register', authRequired: false },
  contact: { page: 'contact', label: 'Contact & Support', path: '/contact', authRequired: false },
};

const VALID_TASK_TYPES = ['Assignment', 'Lab', 'Project', 'Quiz', 'Exam Preparation', 'Other'];
const VALID_WEIGHTS = ['Low', 'Medium', 'High', 'Critical'];
const VALID_DIFFICULTIES = ['Easy', 'Medium', 'Hard'];

const PLACEHOLDER_KEYS = new Set([
  'your_gemini_api_key_here',
  'your_api_key_here',
  'replace_me',
  'changeme',
]);

/**
 * Returns the configured Gemini model name dynamically.
 */
function getModelName() {
  return (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
}

/**
 * Returns the configured Gemini API key or empty string if missing/placeholder.
 * Accepts any valid Google AI / Gemini key format without prefix/length restrictions.
 */
function getApiKey() {
  const raw = (process.env.GEMINI_API_KEY || '').trim();
  const key = raw.replace(/^['"]|['"]$/g, '').trim();
  if (!key || PLACEHOLDER_KEYS.has(key.toLowerCase())) {
    return '';
  }
  return key;
}

/**
 * Reports non-sensitive assistant configuration status.
 */
function getChatStatus() {
  return {
    configured: Boolean(getApiKey()),
    model: getModelName(),
  };
}

/**
 * Validates and normalizes incoming chat message history.
 * Throws a 400 error if validation fails.
 */
function validateChatMessages(rawMessages) {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    const err = new Error('Please provide at least one message.');
    err.statusCode = 400;
    throw err;
  }

  if (rawMessages.length > MAX_MESSAGES_IN_REQUEST) {
    const err = new Error(`Conversation payload cannot exceed ${MAX_MESSAGES_IN_REQUEST} messages.`);
    err.statusCode = 400;
    throw err;
  }

  const normalized = rawMessages.map((msg, idx) => {
    if (!msg || typeof msg !== 'object') {
      const err = new Error(`Invalid message format at index ${idx}.`);
      err.statusCode = 400;
      throw err;
    }

    const role = msg.role === 'assistant' || msg.role === 'model' ? 'model' : msg.role === 'user' ? 'user' : null;
    if (!role) {
      const err = new Error(`Invalid message role at index ${idx}. Expected "user" or "assistant".`);
      err.statusCode = 400;
      throw err;
    }

    if (typeof msg.content !== 'string') {
      const err = new Error(`Message content at index ${idx} must be a string.`);
      err.statusCode = 400;
      throw err;
    }

    const content = msg.content.trim();
    if (idx === rawMessages.length - 1) {
      if (role !== 'user') {
        const err = new Error('The latest message must come from the user.');
        err.statusCode = 400;
        throw err;
      }
      if (!content) {
        const err = new Error('Message cannot be empty.');
        err.statusCode = 400;
        throw err;
      }
      if (content.length > MAX_MESSAGE_LENGTH) {
        const err = new Error(`Message exceeds the maximum length of ${MAX_MESSAGE_LENGTH} characters.`);
        err.statusCode = 400;
        throw err;
      }
    }

    return { role, content: content.slice(0, MAX_MESSAGE_LENGTH * 2) };
  });

  // Bound context window and ensure Gemini contents start with a user turn
  let sliced = normalized.filter((m) => m.content.length > 0).slice(-MAX_HISTORY_TURNS);
  while (sliced.length > 0 && sliced[0].role !== 'user') {
    sliced = sliced.slice(1);
  }

  if (sliced.length === 0) {
    const err = new Error('Message cannot be empty.');
    err.statusCode = 400;
    throw err;
  }

  return sliced;
}

/**
 * Builds the grounded CampusFlow AI system prompt tailored to auth state & current page.
 */
function buildSystemPrompt({ user, currentPage }) {
  const allowedDomains = process.env.ALLOWED_EMAIL_DOMAINS || 'chitkara.edu.in,chitkara.ac.in,campusflow.ai';
  const pageContext = currentPage ? `The user is currently viewing: "${currentPage}".` : '';

  const baseKnowledge = `You are the CampusFlow AI Assistant — an accurate, helpful academic productivity guide built into the CampusFlow AI web application.

PLATFORM OVERVIEW & REAL ARCHITECTURE:
- Purpose: CampusFlow AI ("Your Academic Life, Intelligently Organized") unifies enrolled subjects, academic tasks, examinations, Attendly attendance monitoring, study planning, and explainable rule-based academic intelligence.
- Pages & Navigation Routes:
  - Dashboard (/dashboard): Academic Health score (0-100%), overall attendance, daily briefing, Next Best Action, today's top priority tasks, upcoming deadlines/exams, and academic risk alerts.
  - Subjects (/subjects): Manage courses (name, code, teacher, credits, attendance threshold, target marks, and internal marks history).
  - Tasks (/tasks): Manage Assignment, Lab, Project, Quiz, Exam Preparation, or Other items. Each task is automatically scored by the Priority Engine.
  - Exams (/exams): Track upcoming exams, dates, syllabus topics, difficulty, and target scores.
  - Academic Records / Attendly (/academic-records, /attendance): Real-time class attendance tracking, attended/conducted logs, safe-miss buffer vs consecutive classes needed, Code Brigade / Chalkpad portal sync (if connected), official report cards, and university circulars.
  - Study Planner (/planner): Generates day-by-day revision schedules based on exam date, daily available hours, syllabus topics, and difficulty, reserving final days (1 to 3+ days depending on horizon) for mock tests and revision.
  - Analytics (/analytics): Marks trajectories, attendance distributions, completion velocity, and Academic Health metrics.
  - Recommendations (/recommendations): Synthesizes risks, tasks, and exams into ranked actionable next steps.
  - Profile (/profile): Student details, avatar photo, password change, and setup tutorial.
  - Public Pages: Home (/), Sign In (/login), Register (/register), Contact & Support (/contact).

EXPLAINABLE INTELLIGENCE FORMULAS (EXACT IMPLEMENTATION):
1. Priority Engine (0-100 score):
   - Weighted formula: Urgency (40%) + Academic Weight (25%) + Effort (20%) + Difficulty (15%).
   - Labels: HIGH (>= 65), MEDIUM (35-64), LOW (< 35). Overdue or due-today tasks receive maximum urgency.
2. Attendly Attendance & Recovery Formula (default 75% institutional threshold):
   - Classifications: GOOD_STANDING (>= threshold + 5%), WARNING (threshold to < threshold + 5%), SHORTAGE (< threshold).
   - Consecutive classes required when below target: ceil((targetRatio * conducted - attended) / (1 - targetRatio)).
   - Allowable safe misses when meeting target: floor((attended - targetRatio * conducted) / targetRatio).
3. Risk Engine: Flags attendance shortfalls, declining marks across recent assessments, urgent/soon exams, and overdue/heavy pending tasks.
4. Conflict Engine: Scans a rolling 48-hour window for overlapping task deadlines and upcoming exams (>= 3 obligations, or >= 2 obligations including an exam).
5. Registration & Auth FAQ:
   - Permitted university email domains: ${allowedDomains}.
   - Supports 2-step Email OTP verification, bcrypt password hashing, password reset links, and JWT sessions.

RESPONSE RULES:
- Be concise, accurate, and practical. Use short bullet lists and bold key figures when helpful.
- Use plain text for math comparisons and ranges (e.g. ">= 65", "35-64", "< 75%") instead of LaTeX dollar-sign delimiters.
- Never invent or guess a user's personal grades, tasks, attendance, or exam dates. Always call tools when asked about the student's own data.
- Never claim a file, email, or record was deleted unless confirmed. Calling delete_task only initiates a confirmation card for the user.
- If asked to open or go to a page, call navigate_to_page so the UI displays a direct navigation button.`;

  if (!user) {
    return `${baseKnowledge}

CURRENT SESSION:
- Visitor is NOT signed in (public/guest mode). ${pageContext}
- You do NOT have access to any personal student data. If the user asks about their personal tasks, marks, or attendance, explain kindly that they need to sign in first and offer navigation to Sign In (/login) or Register (/register).`;
  }

  return `${baseKnowledge}

CURRENT AUTHENTICATED STUDENT:
- Name: ${user.name || 'Student'}
- University: ${user.university || 'Not specified'}
- Course: ${user.course || 'Not specified'}${user.semester ? ` (Semester ${user.semester})` : ''}
- ${pageContext}
- Today's ISO timestamp: ${new Date().toISOString()}
- You have tool access to read this student's subjects, attendance, risks, conflicts, tasks, exams, and study plans, and to create/complete tasks or request deletion confirmation.`;
}

/**
 * Builds Gemini function declarations scoped to authentication status.
 */
function getToolDeclarations(isAuthenticated) {
  const publicTools = [
    {
      name: 'navigate_to_page',
      description: 'Suggest or link to a CampusFlow AI page so the user can jump directly to it.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          page: {
            type: Type.STRING,
            description: 'Target page key: dashboard, subjects, tasks, exams, records, planner, analytics, recommendations, profile, landing, login, register, or contact.',
          },
          reason: {
            type: Type.STRING,
            description: 'Short label explaining why to open that page.',
          },
        },
        required: ['page'],
      },
    },
    {
      name: 'calculate_attendance_projection',
      description: 'Deterministically compute attendance percentage, standing, classes required to reach target, and safe misses.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          attended: { type: Type.NUMBER, description: 'Number of classes attended.' },
          conducted: { type: Type.NUMBER, description: 'Total number of classes conducted.' },
          threshold: { type: Type.NUMBER, description: 'Target percentage threshold (defaults to 75).' },
        },
        required: ['attended', 'conducted'],
      },
    },
  ];

  if (!isAuthenticated) {
    return publicTools;
  }

  const studentTools = [
    {
      name: 'get_academic_overview',
      description: 'Fetch live Academic Health score, overall attendance, subject-wise attendance and recovery guidance, risk alerts, 48h conflicts, top priority tasks, upcoming exams, and recommendations.',
      parameters: { type: Type.OBJECT, properties: {} },
    },
    {
      name: 'list_tasks',
      description: 'List the student tasks with priority scores, deadlines, subjects, and statuses.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          status: { type: Type.STRING, description: 'Optional filter: Pending, In Progress, or Completed.' },
          priorityLevel: { type: Type.STRING, description: 'Optional filter: HIGH, MEDIUM, or LOW.' },
        },
      },
    },
    {
      name: 'list_exams_and_study_plans',
      description: 'List the student upcoming/completed exams and active study plans with progress counts.',
      parameters: { type: Type.OBJECT, properties: {} },
    },
    {
      name: 'create_task',
      description: 'Create a new academic task for the student and automatically calculate its Priority Score.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Task title (e.g., "DBMS Normalization Assignment").' },
          type: { type: Type.STRING, description: 'One of: Assignment, Lab, Project, Quiz, Exam Preparation, Other.' },
          deadline: { type: Type.STRING, description: 'ISO 8601 date or YYYY-MM-DD deadline string.' },
          estimatedHours: { type: Type.NUMBER, description: 'Estimated effort in hours (0.5 to 100).' },
          subjectQuery: { type: Type.STRING, description: 'Optional subject name or code to link (e.g., "DBMS" or "CS3001").' },
          academicWeight: { type: Type.STRING, description: 'Optional: Low, Medium, High, or Critical.' },
          difficulty: { type: Type.STRING, description: 'Optional: Easy, Medium, or Hard.' },
          description: { type: Type.STRING, description: 'Optional short task notes.' },
        },
        required: ['title', 'deadline', 'estimatedHours'],
      },
    },
    {
      name: 'complete_task',
      description: 'Mark an existing task as Completed.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskId: { type: Type.STRING, description: 'Task MongoDB ObjectId if known.' },
          title: { type: Type.STRING, description: 'Task title to match if taskId is unknown.' },
        },
      },
    },
    {
      name: 'delete_task',
      description: 'Request deletion of a task. Never deletes immediately; triggers an explicit UI confirmation step for the user.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskId: { type: Type.STRING, description: 'Task MongoDB ObjectId if known.' },
          title: { type: Type.STRING, description: 'Task title to match if taskId is unknown.' },
        },
      },
    },
  ];

  return [...publicTools, ...studentTools];
}

/**
 * Resolves a single student-owned task by ObjectId or case-insensitive title match.
 */
async function findStudentTask(userId, { taskId, title }) {
  if (taskId && mongoose.Types.ObjectId.isValid(taskId)) {
    const byId = await Task.findOne({ _id: taskId, user: userId }).populate('subject', 'name code');
    if (byId) return byId;
  }

  if (typeof title === 'string' && title.trim()) {
    const needle = title.trim().toLowerCase();
    const candidates = await Task.find({ user: userId }).populate('subject', 'name code');
    const exact = candidates.find((t) => t.title.toLowerCase() === needle);
    if (exact) return exact;
    const partial = candidates.find((t) => t.title.toLowerCase().includes(needle));
    if (partial) return partial;
  }

  return null;
}

/**
 * Executes a single Gemini tool call safely and updates turn side-effect metadata.
 */
async function executeToolCall(call, { user, state }) {
  const name = call.name;
  const args = call.args || {};

  if (name === 'navigate_to_page') {
    const key = String(args.page || '').toLowerCase().trim();
    const target = ALLOWED_PAGES[key];
    if (!target) {
      return { error: `Unknown page "${key}".` };
    }
    if (!user && target.authRequired) {
      const loginTarget = ALLOWED_PAGES.login;
      state.suggestedPages.set(loginTarget.page, { ...loginTarget, reason: 'Sign in required' });
      return {
        navigated: false,
        requiresAuth: true,
        suggestedPage: loginTarget,
        message: 'Sign in is required to access that page; suggested Sign In instead.',
      };
    }
    state.suggestedPages.set(target.page, { ...target, reason: args.reason || `Open ${target.label}` });
    return { suggestedPage: target };
  }

  if (name === 'calculate_attendance_projection') {
    const conducted = Math.max(0, Number(args.conducted) || 0);
    const attended = Math.min(conducted, Math.max(0, Number(args.attended) || 0));
    const threshold = Math.min(100, Math.max(1, Number(args.threshold) || 75));
    const percentage = calculatePercentage(attended, conducted);
    const standing = determineStanding(percentage, threshold, conducted);
    const toAttend = calculateClassesToAttend(attended, conducted, threshold);
    const canMiss = calculateClassesCanMiss(attended, conducted, threshold);
    return {
      attended,
      conducted,
      threshold,
      percentage,
      standing: standing.label,
      classesNeeded: toAttend.required,
      impossible100: Boolean(toAttend.impossible),
      safeMisses: canMiss.canMiss,
      guidance: percentage < threshold ? toAttend.message : canMiss.message,
    };
  }

  // All remaining tools strictly require an authenticated user
  if (!user) {
    return { error: 'Authentication required to access student data.' };
  }

  const userId = user._id;

  if (name === 'get_academic_overview') {
    const [subjects, tasks, exams] = await Promise.all([
      Subject.find({ user: userId, isActive: true }),
      Task.find({ user: userId }).populate('subject', 'name code'),
      Exam.find({ user: userId }).populate('subject', 'name code'),
    ]);

    const prioritizedTasks = calculatePriorities(tasks);
    const risks = computeAllRisks(subjects, exams, tasks);
    const conflicts = detectConflicts(tasks, exams);
    const academicHealth = computeAcademicHealth(subjects, tasks);
    const recommendations = generateRecommendations({ tasks: prioritizedTasks, subjects, exams, risks, conflicts });

    let totalConducted = 0;
    let totalAttended = 0;
    const subjectsSummary = subjects.map((s) => {
      const conducted = s.totalClasses || 0;
      const attended = s.attendedClasses || 0;
      const threshold = s.attendanceThreshold || 75;
      totalConducted += conducted;
      totalAttended += attended;
      const pct = calculatePercentage(attended, conducted);
      const toAttend = calculateClassesToAttend(attended, conducted, threshold);
      const canMiss = calculateClassesCanMiss(attended, conducted, threshold);
      return {
        name: s.name,
        code: s.code,
        attendancePct: pct,
        attended,
        conducted,
        threshold,
        currentMarks: s.currentMarks || 0,
        classesNeeded: toAttend.required,
        safeMisses: canMiss.canMiss,
        guidance: pct < threshold ? toAttend.message : canMiss.message,
      };
    });

    const overallAttendance = totalConducted > 0 ? calculatePercentage(totalAttended, totalConducted) : null;

    return {
      academicHealth,
      overallAttendance,
      totalSubjects: subjects.length,
      subjectsSummary,
      topTasks: prioritizedTasks.slice(0, 6).map((t) => ({
        id: String(t._id),
        title: t.title,
        subject: t.subject?.name || null,
        deadline: t.deadline,
        status: t.status,
        estimatedHours: t.estimatedHours,
        priorityScore: t.priorityScore,
        priorityLevel: t.priorityLevel,
        explanation: t.priorityExplanation,
      })),
      upcomingExams: exams
        .filter((e) => e.status === 'Upcoming' && new Date(e.date) >= new Date())
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .slice(0, 5)
        .map((e) => ({
          name: e.name,
          subject: e.subject?.name || null,
          date: e.date,
          difficulty: e.difficulty,
        })),
      risks: risks.filter((r) => r.riskLevel === 'HIGH' || r.riskLevel === 'MEDIUM').map((r) => ({
        subjectName: r.subjectName,
        riskLevel: r.riskLevel,
        riskScore: r.riskScore,
        alerts: r.alerts,
      })),
      conflicts: {
        hasConflict: conflicts.hasConflict,
        severity: conflicts.severity,
        explanation: conflicts.explanation,
      },
      topRecommendations: recommendations.slice(0, 4).map((r) => ({
        title: r.title,
        description: r.description,
        category: r.category,
      })),
    };
  }

  if (name === 'list_tasks') {
    const filter = { user: userId };
    if (args.status && ['Pending', 'In Progress', 'Completed'].includes(args.status)) {
      filter.status = args.status;
    }
    const tasks = await Task.find(filter).populate('subject', 'name code').sort({ deadline: 1 }).limit(25);
    const filtered = args.priorityLevel
      ? tasks.filter((t) => t.priorityLevel === String(args.priorityLevel).toUpperCase())
      : tasks;

    return {
      count: filtered.length,
      tasks: filtered.map((t) => ({
        id: String(t._id),
        title: t.title,
        type: t.type,
        status: t.status,
        subject: t.subject?.name || null,
        deadline: t.deadline,
        estimatedHours: t.estimatedHours,
        priorityScore: t.priorityScore,
        priorityLevel: t.priorityLevel,
      })),
    };
  }

  if (name === 'list_exams_and_study_plans') {
    const [exams, plans] = await Promise.all([
      Exam.find({ user: userId }).populate('subject', 'name code').sort({ date: 1 }),
      StudyPlan.find({ user: userId, isActive: true }).populate('subject', 'name code').sort({ examDate: 1 }),
    ]);

    return {
      exams: exams.map((e) => ({
        id: String(e._id),
        name: e.name,
        subject: e.subject?.name || null,
        date: e.date,
        status: e.status,
        difficulty: e.difficulty,
        targetScore: e.targetScore,
        syllabus: e.syllabus,
      })),
      studyPlans: plans.map((p) => {
        const totalDays = Array.isArray(p.schedule) ? p.schedule.length : 0;
        const completedDays = Array.isArray(p.schedule) ? p.schedule.filter((d) => d.completed).length : 0;
        return {
          id: String(p._id),
          title: p.title,
          subject: p.subject?.name || null,
          examDate: p.examDate,
          availableHoursPerDay: p.availableHoursPerDay,
          completedDays,
          totalDays,
        };
      }),
    };
  }

  if (name === 'create_task') {
    const title = typeof args.title === 'string' ? args.title.trim().slice(0, 200) : '';
    const parsedDate = args.deadline ? new Date(args.deadline) : null;
    const hours = Number(args.estimatedHours);

    if (!title || !parsedDate || Number.isNaN(parsedDate.getTime()) || Number.isNaN(hours)) {
      return { error: 'Valid title, deadline date, and estimatedHours are required to create a task.' };
    }

    let subjectId = null;
    let subjectName = null;
    if (typeof args.subjectQuery === 'string' && args.subjectQuery.trim()) {
      const q = args.subjectQuery.trim().toLowerCase();
      const subjects = await Subject.find({ user: userId, isActive: true });
      const matched = subjects.find(
        (s) => s.code.toLowerCase() === q || s.name.toLowerCase().includes(q) || q.includes(s.code.toLowerCase())
      );
      if (matched) {
        subjectId = matched._id;
        subjectName = matched.name;
      }
    }

    const taskData = {
      user: userId,
      subject: subjectId,
      title,
      description: typeof args.description === 'string' ? args.description.trim().slice(0, 1000) : '',
      type: VALID_TASK_TYPES.includes(args.type) ? args.type : 'Assignment',
      status: 'Pending',
      deadline: parsedDate,
      estimatedHours: Math.min(100, Math.max(0.5, hours)),
      academicWeight: VALID_WEIGHTS.includes(args.academicWeight) ? args.academicWeight : 'Medium',
      difficulty: VALID_DIFFICULTIES.includes(args.difficulty) ? args.difficulty : 'Medium',
    };

    const priority = calculateTaskPriority(taskData);
    taskData.priorityScore = priority.priorityScore;
    taskData.priorityLevel = priority.priorityLevel;
    taskData.priorityExplanation = priority.priorityExplanation;

    const created = await Task.create(taskData);
    state.mutatedResources.add('tasks');
    state.suggestedPages.set('tasks', { ...ALLOWED_PAGES.tasks, reason: 'View in Tasks' });

    return {
      created: true,
      task: {
        id: String(created._id),
        title: created.title,
        subject: subjectName,
        type: created.type,
        deadline: created.deadline,
        estimatedHours: created.estimatedHours,
        priorityScore: created.priorityScore,
        priorityLevel: created.priorityLevel,
        priorityExplanation: created.priorityExplanation,
      },
    };
  }

  if (name === 'complete_task') {
    const task = await findStudentTask(userId, args);
    if (!task) {
      return { error: 'Could not find a matching task to complete.' };
    }

    task.status = 'Completed';
    if (!task.completedAt) task.completedAt = new Date();
    const priority = calculateTaskPriority(task);
    task.priorityScore = priority.priorityScore;
    task.priorityLevel = priority.priorityLevel;
    task.priorityExplanation = priority.priorityExplanation;
    await task.save();

    state.mutatedResources.add('tasks');
    return {
      completed: true,
      task: { id: String(task._id), title: task.title, status: task.status },
    };
  }

  if (name === 'delete_task') {
    const task = await findStudentTask(userId, args);
    if (!task) {
      return { error: 'Could not find a matching task to delete.' };
    }

    // Never execute deletion inside the tool loop — always require explicit user confirmation
    state.pendingConfirmation = {
      type: 'delete_task',
      targetId: String(task._id),
      title: task.title,
      subject: task.subject?.name || null,
      deadline: task.deadline,
    };

    return {
      status: 'CONFIRMATION_REQUIRED',
      targetId: String(task._id),
      title: task.title,
      message: 'Explicit user confirmation is required before permanently deleting this task. Ask the user to confirm via the confirmation buttons.',
    };
  }

  return { error: `Unsupported tool "${name}".` };
}

/**
 * Executes an explicitly confirmed destructive action (e.g. task deletion).
 */
async function executeConfirmedAction({ user, confirmedAction }) {
  if (!user) {
    const err = new Error('Authentication required to confirm this action.');
    err.statusCode = 401;
    throw err;
  }

  if (!confirmedAction || confirmedAction.type !== 'delete_task' || !mongoose.Types.ObjectId.isValid(confirmedAction.targetId)) {
    const err = new Error('Invalid confirmation payload.');
    err.statusCode = 400;
    throw err;
  }

  const task = await Task.findOne({ _id: confirmedAction.targetId, user: user._id });
  if (!task) {
    const err = new Error('Task not found or already deleted.');
    err.statusCode = 404;
    throw err;
  }

  const deletedTitle = task.title;
  await task.deleteOne();

  return {
    reply: `Deleted task **"${deletedTitle}"**.`,
    model: getModelName(),
    suggestedPages: [{ ...ALLOWED_PAGES.tasks, reason: 'Open Tasks' }],
    pendingConfirmation: null,
    mutatedResources: ['tasks'],
  };
}

/**
 * Converts Gemini API SDK errors into clean, user-friendly HTTP errors without masking real failures.
 */
function mapGeminiError(error, modelName = getModelName()) {
  const msg = String(error?.message || '');
  const status = Number(error?.status || error?.statusCode) || 500;

  console.error('[ChatService] Gemini API error:', {
    model: modelName,
    status,
    code: error?.code || undefined,
    message: msg,
  });

  if (status === 404 || msg.includes('NOT_FOUND') || msg.includes('no longer available') || msg.includes('not found for API version')) {
    const err = new Error(`Gemini model "${modelName}" is unavailable or deprecated. Update GEMINI_MODEL in server/.env (e.g. gemini-3.5-flash-lite).`);
    err.statusCode = 502;
    err.code = 'AI_MODEL_NOT_FOUND';
    return err;
  }

  if (status === 401 || status === 403 || msg.includes('API_KEY_INVALID') || msg.includes('API key not valid')) {
    const err = new Error('The configured GEMINI_API_KEY was rejected by Google Gemini. Please verify your key in server/.env.');
    err.statusCode = 502;
    err.code = 'AI_INVALID_KEY';
    return err;
  }

  if (status === 429 || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota')) {
    const err = new Error('Gemini API rate or quota limit reached. Please wait a moment and try again.');
    err.statusCode = 429;
    err.code = 'AI_QUOTA_EXCEEDED';
    return err;
  }

  if (status === 503 || msg.includes('UNAVAILABLE') || msg.includes('high demand')) {
    const err = new Error('Gemini is experiencing temporary high demand. Please click Retry in a moment.');
    err.statusCode = 503;
    err.code = 'AI_SERVICE_BUSY';
    return err;
  }

  const err = new Error('The AI assistant could not reach the Gemini service right now. Please check server logs and try again.');
  err.statusCode = 502;
  err.code = 'AI_UPSTREAM_ERROR';
  return err;
}

/**
 * Invokes generateContent with automatic fallback to FALLBACK_MODEL on transient 503 spikes.
 */
async function callGeminiWithFallback({ ai, modelName, contents, systemInstruction, functionDeclarations }) {
  const candidatesToTry = [modelName];
  if (!process.env.GEMINI_MODEL && modelName !== FALLBACK_MODEL) {
    candidatesToTry.push(FALLBACK_MODEL);
  }

  let lastError;
  for (let i = 0; i < candidatesToTry.length; i++) {
    const activeModel = candidatesToTry[i];
    try {
      const response = await ai.models.generateContent({
        model: activeModel,
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations }],
          temperature: 0.4,
          maxOutputTokens: 1024,
        },
      });
      return { response, activeModel };
    } catch (err) {
      lastError = err;
      const status = Number(err?.status || err?.statusCode) || 500;
      const msg = String(err?.message || '');
      const isTransientBusy = status === 503 || msg.includes('UNAVAILABLE') || msg.includes('high demand');
      if (isTransientBusy && i < candidatesToTry.length - 1) {
        console.warn(`[ChatService] ${activeModel} returned 503 busy; falling back to ${candidatesToTry[i + 1]}`);
        continue;
      }
      throw { err, activeModel };
    }
  }
  throw { err: lastError, activeModel: modelName };
}

/**
 * Generates an assistant reply using Google Gemini with bounded tool-calling turns.
 */
async function generateChatReply({ messages, user = null, currentPage = '' }, { aiClient = null } = {}) {
  const normalizedMessages = validateChatMessages(messages);

  const apiKey = getApiKey();
  if (!aiClient && !apiKey) {
    const err = new Error(
      'AI Assistant is not configured yet. Add a valid GEMINI_API_KEY in server/.env and restart the backend server to enable live responses.'
    );
    err.statusCode = 503;
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  const initialModel = getModelName();
  let usedModel = initialModel;
  const ai = aiClient || new GoogleGenAI({ apiKey });
  const systemInstruction = buildSystemPrompt({ user, currentPage });
  const functionDeclarations = getToolDeclarations(Boolean(user));

  const contents = normalizedMessages.map((msg) => ({
    role: msg.role,
    parts: [{ text: msg.content }],
  }));

  const state = {
    suggestedPages: new Map(),
    pendingConfirmation: null,
    mutatedResources: new Set(),
  };

  let response;
  try {
    for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
      const turn = await callGeminiWithFallback({
        ai,
        modelName: usedModel,
        contents,
        systemInstruction,
        functionDeclarations,
      });
      response = turn.response;
      usedModel = turn.activeModel;

      const functionCalls = response?.functionCalls;
      if (!Array.isArray(functionCalls) || functionCalls.length === 0) {
        break;
      }

      const modelContent = response?.candidates?.[0]?.content;
      if (modelContent) {
        contents.push(modelContent);
      } else {
        contents.push({
          role: 'model',
          parts: functionCalls.map((fc) => ({ functionCall: fc })),
        });
      }

      const responseParts = [];
      for (const call of functionCalls) {
        const output = await executeToolCall(call, { user, state });
        responseParts.push(
          createPartFromFunctionResponse(call.id || '', call.name, { output })
        );
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }
  } catch (caught) {
    const underlying = caught?.err || caught;
    const failedModel = caught?.activeModel || usedModel;
    throw mapGeminiError(underlying, failedModel);
  }

  const replyText = (response?.text || '').trim();
  const fallbackReply = state.pendingConfirmation
    ? `Please confirm whether you want to permanently delete **"${state.pendingConfirmation.title}"**.`
    : 'I completed that request, though no additional summary was returned.';

  return {
    reply: replyText || fallbackReply,
    model: usedModel,
    suggestedPages: Array.from(state.suggestedPages.values()),
    pendingConfirmation: state.pendingConfirmation,
    mutatedResources: Array.from(state.mutatedResources),
  };
}

module.exports = {
  DEFAULT_MODEL,
  FALLBACK_MODEL,
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGES_IN_REQUEST,
  getModelName,
  getApiKey,
  getChatStatus,
  mapGeminiError,
  validateChatMessages,
  buildSystemPrompt,
  getToolDeclarations,
  executeConfirmedAction,
  generateChatReply,
};

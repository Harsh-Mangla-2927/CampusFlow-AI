/**
 * Conflict Engine — CampusFlow AI
 *
 * Detects workload conflicts: multiple major academic obligations within a short time window.
 * Provides actionable recommendations when overload is detected.
 */

const CONFLICT_WINDOW_HOURS = 48; // Detect conflicts within this window
const MAJOR_TASK_THRESHOLD_HOURS = 3; // Tasks requiring 3+ hours are considered "major"
const MS_PER_HOUR = 60 * 60 * 1000;

const getTaskDueDate = (task) => task?.deadline || task?.dueDate || null;
const getExamDate = (exam) => exam?.date || exam?.examDate || null;

const formatLocalYmd = (date) => (
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
);

const isUtcMidnight = (d) => (
  d.getUTCHours() === 0 &&
  d.getUTCMinutes() === 0 &&
  d.getUTCSeconds() === 0 &&
  d.getUTCMilliseconds() === 0
);

/**
 * Checks whether a date falls within [startOfToday, windowHorizonEnd], supporting
 * date-only values stored at UTC or local midnight.
 */
const isDateInHorizon = (rawDate, now = new Date(), windowHours = CONFLICT_WINDOW_HOURS) => {
  if (!rawDate) return false;
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return false;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const windowDays = Math.ceil(windowHours / 24);
  const endOfCalendarHorizon = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + windowDays,
    23,
    59,
    59,
    999
  );
  const rollingEnd = new Date(now.getTime() + windowHours * MS_PER_HOUR);
  const horizonEnd = new Date(Math.max(endOfCalendarHorizon.getTime(), rollingEnd.getTime()));

  if (d >= startOfToday && d <= horizonEnd) {
    return true;
  }

  if (isUtcMidnight(d)) {
    const allowedYmds = new Set();
    for (let offset = 0; offset <= windowDays; offset += 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 0, 0, 0, 0);
      allowedYmds.add(formatLocalYmd(day));
    }
    return allowedYmds.has(d.toISOString().slice(0, 10));
  }

  return false;
};

/**
 * Find tasks and exams that fall within a given number of hours from startOfToday.
 * @param {Array} tasks - Active task documents
 * @param {Array} exams - Upcoming exam documents
 * @param {number} windowHours - Detection window in hours
 * @param {Date} now - Reference timestamp
 * @returns {{ tasksInWindow: Array, examsInWindow: Array }}
 */
const getItemsInWindow = (tasks = [], exams = [], windowHours = CONFLICT_WINDOW_HOURS, now = new Date()) => {
  const tasksInWindow = tasks.filter((task) => (
    task.status !== 'Completed' && isDateInHorizon(getTaskDueDate(task), now, windowHours)
  ));

  const examsInWindow = exams.filter((exam) => (
    exam.status !== 'Completed' && exam.status !== 'Cancelled' && isDateInHorizon(getExamDate(exam), now, windowHours)
  ));

  return { tasksInWindow, examsInWindow };
};

/**
 * Compute total estimated effort for a list of tasks.
 */
const computeTotalEffort = (tasks) =>
  tasks.reduce((sum, task) => sum + (task.estimatedHours || 0), 0);

/**
 * Identify the most effort-intensive task — recommended to start first.
 */
const getMostDemandingTask = (tasks) => {
  if (tasks.length === 0) return null;
  return tasks.reduce((heaviest, task) =>
    task.estimatedHours > heaviest.estimatedHours ? task : heaviest
  );
};

/**
 * Groups items in horizon into 48h colliding clusters (>= 3 obligations, or >= 2 with >= 1 exam).
 */
const findConflictCluster = (tasksInWindow, examsInWindow, windowHours = CONFLICT_WINDOW_HOURS) => {
  const combined = [
    ...tasksInWindow.map((item) => ({ kind: 'task', item, ts: new Date(getTaskDueDate(item)).getTime() })),
    ...examsInWindow.map((item) => ({ kind: 'exam', item, ts: new Date(getExamDate(item)).getTime() })),
  ]
    .filter((entry) => !Number.isNaN(entry.ts))
    .sort((a, b) => a.ts - b.ts);

  const windowMs = windowHours * MS_PER_HOUR;
  let bestCluster = null;

  for (let i = 0; i < combined.length; i += 1) {
    const startTs = combined[i].ts;
    const cluster = combined.filter((entry, idx) => idx >= i && entry.ts - startTs <= windowMs);
    const examCount = cluster.filter((e) => e.kind === 'exam').length;
    if (cluster.length >= 3 || (cluster.length >= 2 && examCount >= 1)) {
      if (!bestCluster || cluster.length > bestCluster.length) {
        bestCluster = cluster;
      }
    }
  }

  if (!bestCluster) {
    return { hasConflict: false, tasksInCluster: tasksInWindow, examsInCluster: examsInWindow };
  }

  return {
    hasConflict: true,
    tasksInCluster: bestCluster.filter((e) => e.kind === 'task').map((e) => e.item),
    examsInCluster: bestCluster.filter((e) => e.kind === 'exam').map((e) => e.item),
  };
};

/**
 * Detect deadline conflicts across tasks and exams within a 48-hour window.
 * @param {Array} tasks - All active tasks
 * @param {Array} exams - All upcoming exams
 * @param {Object} options - Optional { now }
 * @returns {Object} Conflict report with severity, explanation, and recommendations
 */
const detectConflicts = (tasks = [], exams = [], { now = new Date() } = {}) => {
  const { tasksInWindow: horizonTasks, examsInWindow: horizonExams } = getItemsInWindow(
    tasks,
    exams,
    CONFLICT_WINDOW_HOURS,
    now
  );
  const { hasConflict, tasksInCluster, examsInCluster } = findConflictCluster(
    horizonTasks,
    horizonExams,
    CONFLICT_WINDOW_HOURS
  );

  const tasksInWindow = hasConflict ? tasksInCluster : horizonTasks;
  const examsInWindow = hasConflict ? examsInCluster : horizonExams;
  const totalObligations = tasksInWindow.length + examsInWindow.length;
  const totalEffortHours = computeTotalEffort(tasksInWindow);
  const severity = totalObligations >= 5 ? 'SEVERE' : totalObligations >= 3 ? 'HIGH' : 'MODERATE';

  if (!hasConflict) {
    return {
      hasConflict: false,
      severity: 'NONE',
      totalObligations,
      explanation: 'No significant workload conflicts detected in the next 48 hours.',
      recommendations: [],
      tasksInWindow,
      examsInWindow,
    };
  }

  // Build conflict explanation
  const parts = [];
  if (tasksInWindow.length > 0) parts.push(`${tasksInWindow.length} task deadline(s)`);
  if (examsInWindow.length > 0) parts.push(`${examsInWindow.length} exam(s)`);

  const explanation = `DEADLINE OVERLOAD DETECTED: You have ${parts.join(' and ')} within 48 hours, totalling approximately ${totalEffortHours.toFixed(1)} hours of required work.`;

  // Generate recommendations
  const recommendations = [];
  const mostDemanding = getMostDemandingTask(tasksInWindow);

  if (mostDemanding) {
    recommendations.push(
      `Start "${mostDemanding.title}" immediately — it requires the most effort (~${mostDemanding.estimatedHours} hours).`
    );
  }

  if (examsInWindow.length > 0) {
    const examNames = examsInWindow.map((e) => e.name).join(', ');
    recommendations.push(`Prioritise exam preparation for: ${examNames}.`);
  }

  if (totalEffortHours > 12) {
    recommendations.push('Consider delegating or reducing scope on lower-weight tasks if possible.');
  }

  recommendations.push('Break your work into focused 2-hour blocks to maintain productivity without burnout.');

  return {
    hasConflict: true,
    severity,
    totalObligations,
    totalEffortHours: parseFloat(totalEffortHours.toFixed(1)),
    explanation,
    recommendations,
    tasksInWindow,
    examsInWindow,
  };
};

/**
 * Detect conflicts for a specific time window (e.g., 24 hours).
 */
const detectConflictsIn24Hours = (tasks = [], exams = [], { now = new Date() } = {}) => {
  const { tasksInWindow, examsInWindow } = getItemsInWindow(tasks, exams, 24, now);
  return {
    window: '24 hours',
    tasks: tasksInWindow,
    exams: examsInWindow,
    total: tasksInWindow.length + examsInWindow.length,
  };
};

module.exports = { detectConflicts, detectConflictsIn24Hours };

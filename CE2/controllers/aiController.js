/**
 * AI Autopilot Controller — CampusFlow AI
 *
 * Exposes multimodal Gemini document extraction and bulk workspace import:
 *  - POST /api/ai/parse-document
 *  - POST /api/ai/import-extracted
 */

'use strict';

const documentParserService = require('../services/documentParserService');
const reminderService = require('../services/reminderService');

/**
 * @desc    Parse uploaded datesheet/syllabus/assignment PDF or image via Gemini AI
 * @route   POST /api/ai/parse-document
 * @access  Private
 */
const parseDocumentHandler = async (req, res, next) => {
  try {
    const focusFilter = req.body?.focus || req.body?.focusFilter || req.body?.cohortFilter || '';
    const result = await documentParserService.parseDocument({ file: req.file, focusFilter });
    return res.status(200).json({
      success: true,
      message: `Scanned ${result.documentType}: ${result.subjects.length} subject(s), ${result.attendanceUpdates.length} attendance update(s), ${result.exams.length} exam(s), and ${result.tasks.length} task(s).`,
      data: result,
    });
  } catch (error) {
    console.error('[AIController] parse-document error:', {
      fileName: req.file?.originalname,
      mimeType: req.file?.mimetype,
      sizeBytes: req.file?.size,
      statusCode: error.statusCode || error.status || 500,
      code: error.code,
      message: error.message,
    });
    next(error);
  }
};

/**
 * @desc    Import user-reviewed Subjects, Exams, and Tasks and trigger Smart Reminders
 * @route   POST /api/ai/import-extracted
 * @access  Private
 */
const importExtractedHandler = async (req, res, next) => {
  try {
    const { subjects = [], attendanceUpdates = [], exams = [], tasks = [] } = req.body || {};
    const result = await documentParserService.importExtractedItems({
      userId: req.user._id,
      subjects,
      attendanceUpdates,
      exams,
      tasks,
    });

    const {
      subjectsCreated = 0,
      subjectsUpdated = 0,
      attendanceUpdated = 0,
      examsCreated = 0,
      examsUpdated = 0,
      tasksCreated = 0,
      tasksUpdated = 0,
    } = result.summary;
    const totalSubjectsTouched = subjectsCreated + subjectsUpdated;
    const totalExamsTouched = examsCreated + examsUpdated;
    const totalTasksTouched = tasksCreated + tasksUpdated;

    res.status(201).json({
      success: true,
      message: `Synced ${totalSubjectsTouched} subject(s), ${attendanceUpdated} attendance record(s), ${totalExamsTouched} exam(s), and ${totalTasksTouched} task(s) into your workspace.`,
      data: {
        ...result,
        reminderTriggered: true,
      },
    });

    // Non-blocking immediate Smart Reminders sweep for urgent deadlines, conflicts, or attendance thresholds
    setImmediate(() => {
      try {
        void reminderService.runRemindersForUser(req.user._id).catch((err) => {
          console.error('[AIController] Post-import reminder run failed:', err.message);
        });
      } catch (err) {
        console.error('[AIController] Failed scheduling post-import reminders:', err.message);
      }
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { parseDocumentHandler, importExtractedHandler };

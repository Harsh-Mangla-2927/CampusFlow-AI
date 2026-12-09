/**
 * Smart Reminders Routes — CampusFlow AI
 */

'use strict';

const express = require('express');
const router = express.Router();
const { runRemindersNow, getReminderLogs } = require('../controllers/reminderController');
const { protect } = require('../middleware/authMiddleware');
const { reminderLimiter } = require('../middleware/rateLimitMiddleware');

router.use(protect);

router.post('/run-now', reminderLimiter, runRemindersNow);
router.get('/logs', getReminderLogs);

module.exports = router;

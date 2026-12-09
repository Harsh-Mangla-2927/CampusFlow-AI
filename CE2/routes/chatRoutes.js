/**
 * Chat Routes — CampusFlow AI
 */

'use strict';

const express = require('express');
const router = express.Router();
const { getStatus, handleChat } = require('../controllers/chatController');
const { optionalProtect } = require('../middleware/authMiddleware');
const { chatLimiter } = require('../middleware/rateLimitMiddleware');

router.get('/status', getStatus);
router.post('/', chatLimiter, optionalProtect, handleChat);

module.exports = router;

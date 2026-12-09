/**
 * AI Autopilot Routes — CampusFlow AI
 */

'use strict';

const express = require('express');
const router = express.Router();
const { parseDocumentHandler, importExtractedHandler } = require('../controllers/aiController');
const { protect } = require('../middleware/authMiddleware');
const { chatLimiter } = require('../middleware/rateLimitMiddleware');
const { uploadDocumentMiddleware } = require('../middleware/uploadMiddleware');

router.use(protect);

router.post('/parse-document', chatLimiter, uploadDocumentMiddleware, parseDocumentHandler);
router.post('/import-extracted', importExtractedHandler);

module.exports = router;

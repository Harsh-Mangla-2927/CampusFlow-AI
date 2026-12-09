/**
 * Chat Controller — CampusFlow AI
 *
 * Handles HTTP requests for the AI Chatbot widget:
 *  - GET  /api/chat/status  (check if GEMINI_API_KEY is configured)
 *  - POST /api/chat         (send conversation turn or confirmed destructive action)
 */

'use strict';

const chatService = require('../services/chatService');

/**
 * @desc    Check AI chatbot configuration status (never exposes secrets)
 * @route   GET /api/chat/status
 * @access  Public
 */
const getStatus = (req, res) => {
  const status = chatService.getChatStatus();
  return res.status(200).json({
    success: true,
    data: status,
  });
};

/**
 * @desc    Process a chat conversation turn or confirmed destructive action
 * @route   POST /api/chat
 * @access  Public (guest mode) / Private (authenticated student tools when JWT provided)
 */
const handleChat = async (req, res, next) => {
  try {
    const { messages, message, currentPage, confirmedAction } = req.body || {};

    if (confirmedAction) {
      const result = await chatService.executeConfirmedAction({
        user: req.user,
        confirmedAction,
      });
      return res.status(200).json({
        success: true,
        data: result,
      });
    }

    const normalizedInput = Array.isArray(messages)
      ? messages
      : typeof message === 'string'
        ? [{ role: 'user', content: message }]
        : null;

    if (!normalizedInput) {
      return res.status(400).json({
        success: false,
        message: 'Provide a "messages" array or a "message" string.',
      });
    }

    const pageStr = typeof currentPage === 'string' ? currentPage.slice(0, 64) : '';
    const result = await chatService.generateChatReply({
      messages: normalizedInput,
      user: req.user || null,
      currentPage: pageStr,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code || undefined,
        message: error.message,
      });
    }
    next(error);
  }
};

module.exports = { getStatus, handleChat };

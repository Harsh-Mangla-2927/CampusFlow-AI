const jwt = require('jsonwebtoken');
const User = require('../models/User');

/**
 * Extracts and verifies a Bearer JWT token from the Authorization header.
 * Rejects short-lived `OTP_CHALLENGE` tokens and returns the authenticated user document
 * (without password), or throws an Error with `statusCode = 401`.
 *
 * @param {import('express').Request} req
 * @returns {Promise<import('mongoose').Document>} Authenticated User document without password.
 */
const resolveAuthenticatedUser = async (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer')) {
    const err = new Error('Access denied. No authentication token provided.');
    err.statusCode = 401;
    throw err;
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    const err = new Error('Access denied. No authentication token provided.');
    err.statusCode = 401;
    throw err;
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.purpose === 'OTP_CHALLENGE' || !decoded.id) {
      const err = new Error('Access denied. Complete OTP verification to access this resource.');
      err.statusCode = 401;
      throw err;
    }

    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      const err = new Error('The user associated with this token no longer exists.');
      err.statusCode = 401;
      throw err;
    }

    return user;
  } catch (error) {
    if (error.statusCode) throw error;
    if (error.name === 'JsonWebTokenError') {
      const err = new Error('Invalid authentication token.');
      err.statusCode = 401;
      throw err;
    }
    if (error.name === 'TokenExpiredError') {
      const err = new Error('Authentication token has expired. Please log in again.');
      err.statusCode = 401;
      throw err;
    }
    const err = new Error('Authentication failed.');
    err.statusCode = 401;
    throw err;
  }
};

/**
 * Express middleware enforcing a valid authenticated session on protected routes.
 * Populates `req.user` or responds with HTTP 401 JSON when authentication fails.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {Promise<void>}
 */
const protect = async (req, res, next) => {
  try {
    req.user = await resolveAuthenticatedUser(req);
    next();
  } catch (error) {
    return res.status(error.statusCode || 401).json({
      success: false,
      message: error.message || 'Authentication failed.',
    });
  }
};

/**
 * Attaches `req.user` when a valid Bearer token is present; sets `req.user = null`
 * for anonymous requests while rejecting malformed or expired tokens with HTTP 401.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {Promise<void>}
 */
const optionalProtect = async (req, res, next) => {
  if (!req.headers.authorization || !req.headers.authorization.startsWith('Bearer')) {
    req.user = null;
    return next();
  }

  try {
    req.user = await resolveAuthenticatedUser(req);
    next();
  } catch (error) {
    return res.status(error.statusCode || 401).json({
      success: false,
      message: error.message || 'Authentication failed.',
    });
  }
};

module.exports = { protect, optionalProtect };

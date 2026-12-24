'use strict';

/**
 * Final error handler: every error becomes the contract shape
 * { error: { code, message } }. Never leaks stack traces.
 */

const { ApiError } = require('../errors/codes');
const { defaultLogger } = require('../utils/logger');

function notFound(_req, _res, next) {
  next(new ApiError('NOT_FOUND'));
}

function errorHandler(logger = defaultLogger) {
  // Express identifies error handlers by arity, so `_next` must stay.
  return function handleError(err, req, res, _next) {
    let apiErr = err;
    if (!(err instanceof ApiError)) {
      if (err && err.type === 'entity.parse.failed') {
        apiErr = new ApiError('VALIDATION_ERROR', 'Request body must be valid JSON.');
      } else {
        logger.error('unhandled error', { path: req.path, err: err && err.message });
        return res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error.' } });
      }
    }
    return res.status(apiErr.status).json(apiErr.toJSON());
  };
}

module.exports = { notFound, errorHandler };

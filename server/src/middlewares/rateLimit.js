const redis = require('../config/redis');

/**
 * Fixed-window rate limiter backed by Redis.
 * Fails open: if Redis is missing or down, requests are allowed.
 */
const rateLimit = ({ name, max, windowSec, keyBy = 'ip' }) => async (req, res, next) => {
  if (!redis || redis.status !== 'ready') return next();

  const id = keyBy === 'user' && req.user ? `u:${req.user.id}` : `ip:${req.ip}`;
  const key = `rl:${name}:${id}`;

  try {
    const [[, count], [, ttl]] = await redis.multi().incr(key).ttl(key).exec();
    if (ttl === -1) await redis.expire(key, windowSec);

    if (count > max) {
      res.set('Retry-After', String(ttl > 0 ? ttl : windowSec));
      return res.status(429).json({ success: false, message: 'Too many requests, please try again later.' });
    }
  } catch (err) {
    console.error('[RATE_LIMIT] Redis error, allowing request:', err.message);
  }
  next();
};

module.exports = { rateLimit };

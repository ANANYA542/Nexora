const Redis = require('ioredis');

// Optional: if REDIS_URL is not set, the app runs without Redis.
let client = null;

if (process.env.REDIS_URL) {
  client = new Redis(process.env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  client.on('connect', () => console.log('Redis connected'));
  client.on('error', (err) => console.error('[REDIS] Error:', err.message));
}

module.exports = client;

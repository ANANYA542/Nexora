require('dotenv').config();
const app = require('./app');
const pool = require('./src/config/db');

const PORT = process.env.PORT || 5000;

const start = async () => {
  try {

    await pool.query('SELECT 1');
    console.log('Database connected');

    // Ensure passkey tables exist (idempotent: CREATE ... IF NOT EXISTS).
    // Runs on boot because the Render free plan has no shell / pre-deploy command.
    try {
      const passkeySql = require('fs').readFileSync(
        require('path').join(__dirname, 'migrations', '011_passkeys.sql'), 'utf8'
      );
      await pool.query(passkeySql);
      console.log('Passkey tables ready');
    } catch (err) {
      console.error('Passkey migration failed (passkey login will not work):', err.message);
    }

    const server = app.listen(PORT, () => {
      console.log(`Server successfully started on port ${PORT}`);
      console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);

      const RENDER_EXTERNAL_URL = process.env.RENDER_EXTERNAL_URL;
      if (RENDER_EXTERNAL_URL) {
        setInterval(() => {
          require('axios').get(`${RENDER_EXTERNAL_URL}/health`)
            .then(() => console.log(`[KEEP-ALIVE] Pinged ${RENDER_EXTERNAL_URL}/health`))
            .catch(err => console.error('[KEEP-ALIVE] Error:', err.message));
        }, 1000 * 60 * 14); // 14 minutes
      }
    });
    // Graceful shutdown: when the Auto Scaling Group removes a server, finish
    // in-flight requests before exiting instead of cutting them off.
    const shutdown = (signal) => {
      console.log(`${signal} received, shutting down gracefully`);
      server.close(() => pool.end().finally(() => process.exit(0)));
      setTimeout(() => process.exit(0), 20000).unref();
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
};

start();


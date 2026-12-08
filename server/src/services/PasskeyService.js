const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const pool = require('../config/db');
const userRepository = require('../repositories/UserRepository');
const authService = require('./AuthService');
const AppError = require('../utils/AppError');

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function rpConfig() {
  const rpID = process.env.RP_ID;
  const origin = process.env.RP_ORIGIN;
  if (!rpID || !origin) {
    throw new AppError('Passkeys are not configured on the server (RP_ID / RP_ORIGIN missing)', 500);
  }
  return { rpID, origin, rpName: process.env.RP_NAME || 'Nexora' };
}

class PasskeyService {
  // ---------- Registration (user is logged in) ----------
  async registerOptions(userId) {
    const { rpID, rpName } = rpConfig();
    const user = await userRepository.findById(userId);
    if (!user) throw new AppError('User not found', 404);

    const { rows: existing } = await pool.query(
      'SELECT credential_id, transports FROM passkeys WHERE user_id = $1',
      [userId]
    );

    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userName: user.email,
      userDisplayName: user.name,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.credential_id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });

    await this._saveChallenge(options.challenge, 'register', userId);
    return options;
  }

  async registerVerify(userId, response, name) {
    const { rpID, origin } = rpConfig();
    if (!response) throw new AppError('Passkey response is required', 400);

    const { rows } = await pool.query(
      `DELETE FROM webauthn_challenges
        WHERE user_id = $1 AND type = 'register' AND expires_at > NOW()
        RETURNING challenge`,
      [userId]
    );
    const challenges = rows.map((r) => r.challenge);
    if (challenges.length === 0) throw new AppError('Passkey request expired, please try again', 400);

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: (c) => challenges.includes(c),
        expectedOrigin: origin,
        expectedRPID: rpID,
      });
    } catch (err) {
      throw new AppError(`Passkey registration failed: ${err.message}`, 400);
    }
    if (!verification.verified) throw new AppError('Passkey registration failed', 400);

    const { credential } = verification.registrationInfo;
    const label = (typeof name === 'string' && name.trim().slice(0, 100)) || 'Passkey';

    try {
      const { rows: inserted } = await pool.query(
        `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports, name)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, name, created_at, last_used_at`,
        [userId, credential.id, Buffer.from(credential.publicKey), credential.counter,
          credential.transports || [], label]
      );
      return inserted[0];
    } catch (err) {
      if (err.code === '23505') throw new AppError('This passkey is already registered', 409);
      throw err;
    }
  }

  // ---------- Login (public, usernameless) ----------
  async loginOptions() {
    const { rpID } = rpConfig();
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' });
    const challengeId = await this._saveChallenge(options.challenge, 'login', null);
    return { options, challengeId };
  }

  async loginVerify(challengeId, response) {
    const { rpID, origin } = rpConfig();
    if (!challengeId || !response?.id) throw new AppError('Invalid passkey sign-in request', 400);

    const { rows: chRows } = await pool.query(
      `DELETE FROM webauthn_challenges
        WHERE id = $1 AND type = 'login' AND expires_at > NOW()
        RETURNING challenge`,
      [challengeId]
    ).catch(() => ({ rows: [] })); // malformed UUID -> treat as expired
    if (chRows.length === 0) throw new AppError('Passkey request expired, please try again', 400);

    const { rows } = await pool.query('SELECT * FROM passkeys WHERE credential_id = $1', [response.id]);
    const pk = rows[0];
    if (!pk) throw new AppError('This passkey is not registered with any account', 400);

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: chRows[0].challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: pk.credential_id,
          publicKey: new Uint8Array(pk.public_key),
          counter: Number(pk.counter),
          transports: pk.transports,
        },
      });
    } catch (err) {
      throw new AppError(`Passkey sign-in failed: ${err.message}`, 400);
    }
    if (!verification.verified) throw new AppError('Passkey sign-in failed', 400);

    await pool.query(
      'UPDATE passkeys SET counter = $1, last_used_at = NOW() WHERE id = $2',
      [verification.authenticationInfo.newCounter, pk.id]
    );

    const user = await userRepository.findById(pk.user_id);
    if (!user) throw new AppError('User not found', 404);
    return { user, token: authService._signToken(user) };
  }

  // ---------- Management (Settings page) ----------
  async list(userId) {
    const { rows } = await pool.query(
      `SELECT id, name, created_at, last_used_at FROM passkeys
        WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );
    return rows;
  }

  async rename(userId, id, name) {
    const label = typeof name === 'string' ? name.trim().slice(0, 100) : '';
    if (!label) throw new AppError('Name is required', 400);
    const { rows } = await pool.query(
      `UPDATE passkeys SET name = $1 WHERE id = $2 AND user_id = $3
       RETURNING id, name, created_at, last_used_at`,
      [label, id, userId]
    ).catch(() => ({ rows: [] }));
    if (!rows[0]) throw new AppError('Passkey not found', 404);
    return rows[0];
  }

  async remove(userId, id) {
    const { rowCount } = await pool.query(
      'DELETE FROM passkeys WHERE id = $1 AND user_id = $2',
      [id, userId]
    ).catch(() => ({ rowCount: 0 }));
    if (!rowCount) throw new AppError('Passkey not found', 404);
    return true;
  }

  // ---------- Helpers ----------
  async _saveChallenge(challenge, type, userId) {
    // Opportunistic cleanup of stale challenges
    await pool.query('DELETE FROM webauthn_challenges WHERE expires_at < NOW()');
    const { rows } = await pool.query(
      `INSERT INTO webauthn_challenges (user_id, challenge, type, expires_at)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, challenge, type, new Date(Date.now() + CHALLENGE_TTL_MS)]
    );
    return rows[0].id;
  }
}

module.exports = new PasskeyService();

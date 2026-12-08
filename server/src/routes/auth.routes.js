const { Router } = require('express');
const authController = require('../controllers/AuthController');
const passkeyController = require('../controllers/PasskeyController');
const { authenticate } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');
const { registerSchema, loginSchema, googleLoginSchema, updateProfileSchema } = require('../validations/schemas');

const router = Router();


router.post('/register', validate(registerSchema), (req, res) => authController.register(req, res));
router.post('/login',    validate(loginSchema),    (req, res) => authController.login(req, res));
router.post('/google',   validate(googleLoginSchema), (req, res) => authController.googleLogin(req, res));

router.post('/forgot-password', (req, res) => authController.forgotPassword(req, res));
router.get('/verify-reset-token', (req, res) => authController.verifyResetToken(req, res));
router.post('/reset-password', (req, res) => authController.resetPassword(req, res));


router.get('/profile',  authenticate, (req, res) => authController.getProfile(req, res));
router.put('/profile',  authenticate, validate(updateProfileSchema), (req, res) => authController.updateProfile(req, res));

// Passkeys (WebAuthn)
router.post('/passkey/login/options',    (req, res) => passkeyController.loginOptions(req, res));
router.post('/passkey/login/verify',     (req, res) => passkeyController.loginVerify(req, res));
router.post('/passkey/register/options', authenticate, (req, res) => passkeyController.registerOptions(req, res));
router.post('/passkey/register/verify',  authenticate, (req, res) => passkeyController.registerVerify(req, res));
router.get('/passkeys',                  authenticate, (req, res) => passkeyController.list(req, res));
router.patch('/passkeys/:id',            authenticate, (req, res) => passkeyController.rename(req, res));
router.delete('/passkeys/:id',           authenticate, (req, res) => passkeyController.remove(req, res));

module.exports = router;

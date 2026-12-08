const passkeyService = require('../services/PasskeyService');
const { sendSuccess } = require('../utils/response');

class PasskeyController {
  async registerOptions(req, res) {
    const options = await passkeyService.registerOptions(req.user.id);
    sendSuccess(res, options);
  }

  async registerVerify(req, res) {
    const { response, name } = req.body;
    const passkey = await passkeyService.registerVerify(req.user.id, response, name);
    sendSuccess(res, { passkey }, 'Passkey added', 201);
  }

  async loginOptions(_req, res) {
    const data = await passkeyService.loginOptions();
    sendSuccess(res, data);
  }

  async loginVerify(req, res) {
    const { challengeId, response } = req.body;
    const { user, token } = await passkeyService.loginVerify(challengeId, response);
    sendSuccess(res, { user, token }, 'Passkey login successful');
  }

  async list(req, res) {
    const passkeys = await passkeyService.list(req.user.id);
    sendSuccess(res, { passkeys });
  }

  async rename(req, res) {
    const passkey = await passkeyService.rename(req.user.id, req.params.id, req.body.name);
    sendSuccess(res, { passkey }, 'Passkey renamed');
  }

  async remove(req, res) {
    await passkeyService.remove(req.user.id, req.params.id);
    sendSuccess(res, null, 'Passkey removed');
  }
}

module.exports = new PasskeyController();

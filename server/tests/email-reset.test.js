process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_KEY = process.env.SUPABASE_KEY || 'test-anon-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-unit-tests-only';

const test = require('node:test');
const assert = require('node:assert/strict');

const mfaService = require('../services/mfaService');
const authController = require('../controllers/authController');
const supabaseService = require('../services/supabaseService');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('mfaService.validateSmtpConfig accepts Gmail SMTP on port 465 and 587', () => {
  const cfg465 = mfaService.validateSmtpConfig({
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: '465',
    SMTP_USER: 'school.sender@gmail.com',
    SMTP_PASS: 'abcd efgh ijkl mnop',
  });
  assert.equal(cfg465.provider, 'gmail');
  assert.equal(cfg465.host, 'smtp.gmail.com');
  assert.equal(cfg465.port, 465);
  assert.match(cfg465.from, /school\.sender@gmail\.com/);

  const cfg587 = mfaService.validateSmtpConfig({
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: '587',
    SMTP_USER: 'school.sender@gmail.com',
    SMTP_PASS: 'abcdefghijklmnop',
    SMTP_FROM: 'BINHS <school.sender@gmail.com>',
  });
  assert.equal(cfg587.port, 587);
});

test('mfaService.validateSmtpConfig accepts Resend sender and rejects missing/placeholder credentials', () => {
  const resendCfg = mfaService.validateSmtpConfig({
    RESEND_API_KEY: 're_live_1234567890',
    SMTP_FROM: 'BINHS <onboarding@resend.dev>',
  });
  assert.equal(resendCfg.provider, 'resend');
  assert.equal(resendCfg.host, 'smtp.resend.com');
  assert.equal(resendCfg.from, 'BINHS <onboarding@resend.dev>');

  assert.throws(
    () => mfaService.validateSmtpConfig({
      RESEND_API_KEY: 're_live_1234567890',
      SMTP_FROM: '',
    }),
    /SMTP_FROM/i
  );

  assert.throws(
    () => mfaService.validateSmtpConfig({
      SMTP_HOST: 'smtp.resend.com',
      SMTP_USER: 'resend',
      SMTP_PASS: '39001dae-ce3a-41e0-841e-7e9994e2fea1',
    }),
    /missing or still a placeholder/i
  );

  assert.throws(
    () => mfaService.validateSmtpConfig({
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '465',
      SMTP_USER: 'school.sender@gmail.com',
      SMTP_PASS: '',
    }),
    /SMTP_USER or SMTP_PASS is missing/i
  );
});

test('authController.forgotPassword sends recovery link via mfaService and allowlists redirect_to', async () => {
  const origGetUser = supabaseService.getUserByUsernameOrEmail;
  const origGetAdminClient = supabaseService.getAdminClient;
  const origSendReset = mfaService.sendPasswordResetEmail;

  let capturedRedirectTo = null;
  let sentPayload = null;

  supabaseService.getUserByUsernameOrEmail = async (email) => ({
    id: 69,
    email,
    full_name: 'Steven Teacher',
    role: 'Teacher',
    is_active: true,
  });

  supabaseService.getAdminClient = () => ({
    auth: {
      admin: {
        async createUser() {
          return { error: { message: 'User already registered' } };
        },
        async generateLink({ options }) {
          capturedRedirectTo = options.redirectTo;
          return {
            data: { properties: { action_link: 'https://example.supabase.co/auth/v1/verify?token=secret-recovery' } },
            error: null,
          };
        },
      },
    },
  });

  mfaService.sendPasswordResetEmail = async (payload) => {
    sentPayload = payload;
    return { messageId: 'msg-123' };
  };

  try {
    // Untrusted redirect_to must fall back to allowlisted origin
    const req = {
      body: {
        email: 'teacher.test@gmail.com',
        redirect_to: 'https://evil-phishing.example.com/reset',
      },
      protocol: 'http',
      get: (h) => (h.toLowerCase() === 'host' ? 'localhost:3000' : ''),
    };
    const res = createMockRes();
    await authController.forgotPassword(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(capturedRedirectTo, 'http://localhost:3000/reset-password.html');
    assert.equal(sentPayload.to, 'teacher.test@gmail.com');
    assert.match(sentPayload.resetLink, /secret-recovery/);
    assert.equal(JSON.stringify(res.body).includes('secret-recovery'), false);
  } finally {
    supabaseService.getUserByUsernameOrEmail = origGetUser;
    supabaseService.getAdminClient = origGetAdminClient;
    mfaService.sendPasswordResetEmail = origSendReset;
  }
});

test('authController.forgotPassword rejects invalid email format cleanly', async () => {
  const res = createMockRes();
  await authController.forgotPassword(
    { body: { email: 'not-an-email' }, protocol: 'http', get: () => 'localhost:3000' },
    res,
    (err) => { throw err; }
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /valid email/i);
});

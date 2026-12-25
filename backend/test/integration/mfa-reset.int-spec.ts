/**
 * Admin resets a login's 2FA (POST /users/:userId/mfa/reset), for someone who
 * lost the phone with the authenticator on it.
 *
 * What it must do: afterwards that login signs in with the password alone.
 * What it must NOT do: work without the Admin's own fresh code, or for a login
 * without users.manage.
 */
import type { INestApplication } from '@nestjs/common';
import { generate } from 'otplib';
import request from 'supertest';
import { clientWithToken, startApp, type Api } from './api-client.js';
import { appDb, createTenant, type TestTenant } from './helpers.js';

process.env.SECURITY_MFA_ENFORCED = 'true';

const db = appDb();
let app: INestApplication;
let owner: TestTenant;
let ownerSecret: string;
let staffSecret: string;
let admin: Api;
let staffId: string;
const staff = { email: '', password: 'Staff-Horse-9' };

const login = (email: string, password: string) =>
  request(app.getHttpServer())
    .post('/auth/login')
    .send({ workspace: owner.slug, login: email, password });

/** A code from a 30-second window not used yet (a used window is refused). */
let lastWindow = -1;
async function code(secret: string): Promise<string> {
  for (;;) {
    const window = Math.floor(Date.now() / 1000 / 30);
    if (window > lastWindow) {
      lastWindow = window;
      return generate({ secret });
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

beforeAll(async () => {
  app = await startApp();
  owner = await createTenant(db, 'mfa-reset');

  // the owner turns 2FA on and signs in with it
  const first = await login(owner.email, owner.password).expect(200);
  const setup = clientWithToken(app, first.body.accessToken);
  ownerSecret = (await setup.post('/auth/mfa/setup').expect(200)).body.secret;
  await setup
    .post('/auth/mfa/enable', { code: await code(ownerSecret) })
    .expect(200);
  const step1 = await login(owner.email, owner.password).expect(200);
  const verified = await request(app.getHttpServer())
    .post('/auth/mfa/verify')
    .send({ mfaToken: step1.body.mfaToken, code: await code(ownerSecret) })
    .expect(200);
  admin = clientWithToken(app, verified.body.accessToken);

  // a staff login that turns 2FA on too
  staff.email = `staff@${owner.slug}.test`;
  staffId = (
    await admin
      .post('/users', { email: staff.email, password: staff.password })
      .expect(201)
  ).body.id;
  const s = clientWithToken(
    app,
    (await login(staff.email, staff.password).expect(200)).body.accessToken,
  );
  staffSecret = (await s.post('/auth/mfa/setup').expect(200)).body.secret;
  await s
    .post('/auth/mfa/enable', { code: await code(staffSecret) })
    .expect(200);
}, 180_000);

afterAll(async () => {
  await app.close();
  await db.close();
});

describe("an Admin resets a login's 2FA", () => {
  it('asks the staff login for a code before the reset', async () => {
    const res = await login(staff.email, staff.password).expect(200);
    expect(res.body.mfaRequired).toBe(true);
  });

  it("refuses without the Admin's own fresh code", async () => {
    const res = await admin.post(`/users/${staffId}/mfa/reset`);
    expect([400, 401, 403]).toContain(res.status);
    expect(JSON.stringify(res.body)).toMatch(/OTP|MFA|STEP_UP|CODE/i);
  });

  it('resets it with the code: then the password alone signs in', async () => {
    const res = await admin
      .post(
        `/users/${staffId}/mfa/reset`,
        {},
        {
          'X-OTP-Code': await code(ownerSecret),
        },
      )
      .expect(200);
    expect(res.body.mfaReset).toBe(true);

    const after = await login(staff.email, staff.password).expect(200);
    expect(after.body.mfaRequired).toBeUndefined();
    expect(after.body.accessToken).toBeDefined();

    const detail = await admin.get(`/users/${staffId}`).expect(200);
    expect(detail.body.mfaEnabled).toBe(false);
  }, 60_000);

  it('is not open to a login without users.manage', async () => {
    const s = clientWithToken(
      app,
      (await login(staff.email, staff.password).expect(200)).body.accessToken,
    );
    const res = await s.post(`/users/${owner.userId}/mfa/reset`);
    expect([401, 403]).toContain(res.status);
    const ownerLogin = await login(owner.email, owner.password).expect(200);
    expect(ownerLogin.body.mfaRequired).toBe(true);
  });
});

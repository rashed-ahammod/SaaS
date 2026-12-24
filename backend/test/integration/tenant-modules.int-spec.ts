/**
 * The per-tenant module switch (reshape plan W0): a company shows only the parts
 * of the product it uses.
 *
 * The point of these tests is the boundary: the switch hides MENUS. It is not a
 * permission and it is not a feature flag the API obeys, so a screen that is
 * hidden can still be reached by a user whose role allows it - which is exactly
 * what lets a company switch a module back on without migrating anything.
 */
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_MODULES } from '../../src/modules/system/modules.js';
import { apiFor, startApp } from './api-client.js';
import { appDb, createTenant, type TestTenant } from './helpers.js';

const db = appDb();
let app: INestApplication;
let co: TestTenant;
let admin: Awaited<ReturnType<typeof apiFor>>;

beforeAll(async () => {
  app = await startApp();
  co = await createTenant(db, 'modules');
  admin = await apiFor(app, co);
}, 60_000);

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('which modules a company shows', () => {
  it('a new company has chosen nothing, so it sees every module', async () => {
    const res = (await admin.get('/tenant/modules').expect(200)).body;
    expect(res).toEqual({
      all: ALL_MODULES,
      enabled: ALL_MODULES,
      chosen: false,
    });
    expect((await admin.get('/auth/me').expect(200)).body.modules).toEqual(
      ALL_MODULES,
    );
  });

  it('the Admin chooses, and /auth/me carries the choice to the menus', async () => {
    const chosen = ['people', 'time', 'payroll', 'finance'];
    const res = (
      await admin.put('/tenant/modules', { modules: chosen }).expect(200)
    ).body;
    expect(res).toEqual({ all: ALL_MODULES, enabled: chosen, chosen: true });

    const me = (await admin.get('/auth/me').expect(200)).body;
    expect(me.modules).toEqual(chosen);
    expect(me.modules).not.toContain('crm');
  });

  it('keeps the catalogue order, whatever order they were sent in', async () => {
    const res = (
      await admin
        .put('/tenant/modules', { modules: ['payroll', 'people'] })
        .expect(200)
    ).body;
    expect(res.enabled).toEqual(['people', 'payroll']);
  });

  it('refuses a module key that does not exist', async () => {
    await admin
      .put('/tenant/modules', { modules: ['people', 'teleportation'] })
      .expect(400);
    await admin.put('/tenant/modules', { modules: 'people' }).expect(400);
  });

  it('hides the menu but does not close the API: a hidden module still answers', async () => {
    const company = (
      await admin
        .post('/companies', {
          legalName: 'Padma Trading Ltd',
          shortName: 'Padma',
        })
        .expect(201)
    ).body;
    await admin.put('/tenant/modules', { modules: ['people'] }).expect(200);

    // CRM is hidden from this company's menu; the Admin's role still opens its
    // API, so switching the module back on needs no migration and loses nothing
    expect((await admin.get('/auth/me').expect(200)).body.modules).toEqual([
      'people',
    ]);
    await admin.get(`/companies/${company.id}/customers`).expect(200);
  });

  it('an empty choice is allowed: the menus show the dashboard and admin only', async () => {
    const res = (
      await admin.put('/tenant/modules', { modules: [] }).expect(200)
    ).body;
    expect(res).toEqual({ all: ALL_MODULES, enabled: [], chosen: true });
  });

  it('is written to the audit log, with what it was before', async () => {
    await admin.put('/tenant/modules', { modules: ['people', 'time'] });
    const entries = (
      await admin
        .get('/audit-log?entity=tenant&action=tenant.modules_set')
        .expect(200)
    ).body.items;
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0].after.modules).toEqual(['people', 'time']);
    expect(entries[0].before.modules).toEqual([]);
  });
});

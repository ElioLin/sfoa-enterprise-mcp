import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_MODULE_IDS,
  ControlPlaneError,
  DshScenarioService,
  type AuditRecord,
  type AuditPayloadEvidenceRecord,
  type AuditWrite,
  type AuditFilter,
  type ControlPlaneRepositoriesWithAuditTrace,
  type DiagnosticConfigRecord,
  type DmlPolicyRecord,
  type BusinessUnitRepository,
  type DshScenarioRepository,
  type PlatformUserRepository,
  type IdentityCredentialRecord,
  type IdentityRouteRecord,
  type IdentityRouteListOptions,
  type ManagedDmlFieldRuleRecord,
  type Page,
  type RuntimeSettingRecord,
  type TotalPage,
  type ToolControlRecord,
} from '@sfoa/control-plane';
import type { IdentityRuntime } from '@sfoa/identity-runtime';
import type { UpstreamInventoryComparison } from '@sfoa/mcp-server';
import type { AdminAccount, AdminApiConfig } from '../config.js';
import { startAdminApiServer, type StartAdminApiServerOptions } from '../http-server.js';

const ORIGIN = 'http://127.0.0.1:5173';
const ADMIN = 'bootstrap-admin';
const PASSWORD = 'correct horse battery staple';
const SCOPED = 'btit';
const SCOPED_PASSWORD = 'btit horse battery staple';
const SCOPED_MODULES = Object.freeze(['dashboard', 'identity-routes', 'audit', 'system', 'agent-integration'] as const);
const SCOPED_ACCOUNT: AdminAccount = Object.freeze({
  username: SCOPED,
  password: SCOPED_PASSWORD,
  fullAccess: false,
  modules: SCOPED_MODULES,
});
const SECRET_MARKERS = ['db-super-secret', 'mcp-super-secret', 'private-key-secret'];
const now = '2026-01-01T00:00:00.000Z';
const TEST_USER_BOUND_TOKEN = `sfoa_ub1_${'a'.repeat(43)}`;

test('P8 snapshot Admin boundary authenticates, checks CSRF, rejects raw metadata and refreshes one object', async (context) => {
  const refreshes: string[] = [];
  const server = await startAdminApiServer({ ...createOptions(PASSWORD, createRepositories()),
    uiSnapshots: { list: async () => [], get: async () => undefined },
    refreshUiSnapshot: async (object, actor) => { refreshes.push(`${object}:${actor}`); },
  });
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');
  assert.equal((await fetch(`${root}/ui-context/snapshots`)).status, 401);
  const login = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, ORIGIN);
  const cookie = login.headers.get('set-cookie')!;
  const { csrfToken } = await login.json() as { csrfToken: string };
  assert.equal((await fetch(`${root}/ui-context/snapshots`, { headers: { Cookie: cookie } })).status, 200);
  const endpoint = `${root}/ui-context/Sample__c/refresh`;
  assert.equal((await postJson(endpoint, {}, ORIGIN, cookie)).status, 403);
  assert.equal((await postJson(endpoint, { rawMetadata: '<xml/>' }, ORIGIN, cookie, csrfToken)).status, 400);
  assert.equal(refreshes.length, 0);
  assert.equal((await postJson(endpoint, {}, ORIGIN, cookie, csrfToken)).status, 200);
  assert.deepEqual(refreshes, [`Sample__c:${ADMIN}`]);
  for (const value of [[{ objectApiName: '*', mode: 'ENFORCE' }], [{ objectApiName: 'Sample__c', mode: 'ENFORCE' }, { objectApiName: 'sample__c', mode: 'OFF' }]]) {
    const response = await fetch(`${root}/system/settings/dynamicFormsObjectPolicies`, { method: 'PUT', headers: mutationHeaders(cookie, csrfToken), body: JSON.stringify({ value }) });
    assert.equal(response.status, 400);
  }
});

test('ADR-0034 a scoped account reaches exactly its modules and is refused everywhere else', async (context) => {
  const server = await startAdminApiServer(createOptions(PASSWORD, createRepositories()));
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');

  // Each account keeps its own password: the scoped credentials never open the bootstrap Admin.
  assert.equal((await postJson(`${root}/auth/login`, { username: ADMIN, password: SCOPED_PASSWORD }, ORIGIN)).status, 401);
  assert.equal((await postJson(`${root}/auth/login`, { username: SCOPED, password: PASSWORD }, ORIGIN)).status, 401);

  const login = await postJson(`${root}/auth/login`, { username: SCOPED, password: SCOPED_PASSWORD }, ORIGIN);
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!;
  const session = await login.json() as Readonly<{ username: string; csrfToken: string; modules: readonly string[] }>;
  assert.equal(session.username, SCOPED);
  assert.deepEqual(session.modules, [...SCOPED_MODULES]);

  const me = await fetch(`${root}/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(me.status, 200);
  assert.deepEqual(
    (await me.json() as Readonly<{ modules: readonly string[] }>).modules,
    [...SCOPED_MODULES],
  );

  // Every endpoint the 运行概览 / 用户身份路由 / 调用审计 / 系统状态 / 智能体接入 pages call,
  // including the read-only dependencies those pages pull from other modules.
  const granted = [
    '/dashboard', '/routes?limit=1&offset=0', '/system/settings', '/system/status',
    '/tools', '/dml-policies?limit=1&offset=0', '/dml-policies/1/managed-fields?limit=1&offset=0',
    '/audits?limit=1&offset=0', '/audits/1', '/audits/1/trace', '/audit-payloads/1',
  ];
  for (const path of granted) {
    const response = await fetch(`${root}${path}`, { headers: { Cookie: cookie } });
    assert.notEqual(response.status, 403, `${path} must be granted to ${SCOPED}`);
    assert.ok(response.status < 500, `${path} responded ${response.status}`);
  }

  // The four modules BTIT does not hold, plus an unregistered path: all default-deny.
  const refused = ['/diagnostic', '/ui-context/snapshots', '/system/settings/auditRetentionDays', '/not-a-console-endpoint'];
  for (const path of refused) {
    const response = await fetch(`${root}${path}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 403, `${path} must be refused for ${SCOPED}`);
    const body = await response.json() as Readonly<{ error: Readonly<{ code: string }>; correlationId: string }>;
    assert.equal(body.error.code, 'MCP_ADMIN_FORBIDDEN');
    assert.match(body.correlationId, /^[0-9a-f-]{36}$/u);
  }

  // A scoped account cannot write outside its modules, even with a valid CSRF token.
  for (const [method, path] of [['PUT', '/tools/get_username'], ['POST', '/dml-policies'], ['PUT', '/diagnostic']] as const) {
    const response = await fetch(`${root}${path}`, {
      method,
      headers: mutationHeaders(cookie, session.csrfToken),
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 403, `${method} ${path} must be refused for ${SCOPED}`);
  }
  // ...while a write inside its modules is accepted (400 here is the strict schema, not the gate).
  const insideModule = await fetch(`${root}/routes/1/verify`, {
    method: 'POST', headers: mutationHeaders(cookie, session.csrfToken), body: JSON.stringify({}),
  });
  assert.notEqual(insideModule.status, 403);

  // The bootstrap Admin is untouched: it still reaches refused endpoints and keeps the router's
  // own 404 for unknown paths instead of a blanket 403.
  const adminLogin = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, ORIGIN);
  const adminCookie = adminLogin.headers.get('set-cookie')!;
  for (const path of ['/diagnostic', '/ui-context/snapshots', '/not-a-console-endpoint']) {
    const response = await fetch(`${root}${path}`, { headers: { Cookie: adminCookie } });
    assert.notEqual(response.status, 403, `${path} must stay reachable for the bootstrap Admin`);
  }
  assert.equal((await fetch(`${root}/not-a-console-endpoint`, { headers: { Cookie: adminCookie } })).status, 404);
});

test('Admin liveness stays UP while database readiness fails with 503', async (context) => {
  const options = createOptions(PASSWORD, createRepositories());
  const server = await startAdminApiServer({
    ...options,
    store: Object.freeze({
      repositories: options.store.repositories,
      health: async () => { throw new Error('database unavailable'); },
    }),
  });
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');

  const health = await fetch(`${root}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'UP' });
  const ready = await fetch(`${root}/ready`);
  assert.equal(ready.status, 503);
  assert.equal((await ready.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code, 'MCP_ADMIN_NOT_READY');
});

test('Admin HTTP boundary enforces auth, Origin, CSRF, strict input, conflicts, and masking', async (context) => {
  const repositories = createRepositories();
  const options = createOptions(PASSWORD, repositories);
  const server = await startAdminApiServer(options);
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');

  const denied = await fetch(`${root}/routes`);
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('cache-control'), 'no-store');

  const badOrigin = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, 'http://evil.invalid');
  assert.equal(badOrigin.status, 403);

  const badLogin = await postJson(`${root}/auth/login`, { username: ADMIN, password: 'not-the-password' }, ORIGIN);
  assert.equal(badLogin.status, 401);

  const login = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, ORIGIN);
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie);
  assert.match(cookie, /HttpOnly/u);
  assert.match(cookie, /SameSite=Strict/u);
  const session = await login.json() as Readonly<{ csrfToken: string }>;
  assert.match(session.csrfToken, /^[A-Za-z0-9_-]+$/u);

  const me = await fetch(`${root}/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(me.status, 200);

  const missingCsrf = await postJson(`${root}/routes`, routeInput(), ORIGIN, cookie);
  assert.equal(missingCsrf.status, 403);

  const wrongOrigin = await postJson(`${root}/routes`, routeInput(), 'http://evil.invalid', cookie, session.csrfToken);
  assert.equal(wrongOrigin.status, 403);

  const created = await postJson(`${root}/routes`, routeInput(), ORIGIN, cookie, session.csrfToken);
  assert.equal(created.status, 201);

  const overPage = await fetch(`${root}/routes?limit=101`, { headers: { Cookie: cookie } });
  assert.equal(overPage.status, 400);

  const repeatedPage = await fetch(`${root}/routes?limit=10&limit=20`, { headers: { Cookie: cookie } });
  assert.equal(repeatedPage.status, 400);

  const injectionPath = await fetch(`${root}/routes/${encodeURIComponent("1 OR 1=1")}`, {
    method: 'DELETE',
    headers: mutationHeaders(cookie, session.csrfToken),
    body: JSON.stringify({ rowVersion: '1' }),
  });
  assert.equal(injectionPath.status, 400);

  const deleteDml = await postJson(`${root}/dml-policies`, {
    objectApiName: 'Lead', allowCreate: true, allowUpdate: false, allowDelete: true, enabled: true, remark: null,
  }, ORIGIN, cookie, session.csrfToken);
  assert.equal(deleteDml.status, 400);

  const invalidManaged = await postJson(`${root}/dml-policies/1/managed-fields`, {
    targetFieldApiName: 'Created_By_AI__c', strategy: 'AI_CREATED_MARKER', applyOnCreate: true,
    applyOnUpdate: true, lookupObjectApiName: null, lookupMatchFieldApiName: null, enabled: true, remark: null,
  }, ORIGIN, cookie, session.csrfToken);
  assert.equal(invalidManaged.status, 400);
  const managedInput = {
    targetFieldApiName: 'Requested_By__c', strategy: 'PLATFORM_USER_LOOKUP', applyOnCreate: true,
    applyOnUpdate: false, lookupObjectApiName: 'Contact', lookupMatchFieldApiName: 'Platform_User_Id__c',
    enabled: true, remark: null,
  } as const;
  const managedCreated = await postJson(`${root}/dml-policies/1/managed-fields`, managedInput, ORIGIN, cookie, session.csrfToken);
  assert.equal(managedCreated.status, 201);
  const fallbackInput = { ...managedInput, strategy: 'PLATFORM_USER_LOOKUP_FALLBACK' };
  for (const invalid of [{ lookupObjectApiName: null }, { lookupMatchFieldApiName: null }, { applyOnCreate: false }, { applyOnUpdate: true }]) {
    const response = await postJson(
      root + '/dml-policies/1/managed-fields', { ...fallbackInput, ...invalid }, ORIGIN, cookie, session.csrfToken);
    assert.equal(response.status, 400);
    const update = await fetch(root + '/dml-policies/1/managed-fields/7', {
      method: 'PUT', headers: mutationHeaders(cookie, session.csrfToken),
      body: JSON.stringify({ ...fallbackInput, rowVersion: '1', ...invalid }),
    });
    assert.equal(update.status, 400);
  }
  const fallbackCreated = await postJson(root + '/dml-policies/1/managed-fields', fallbackInput, ORIGIN, cookie, session.csrfToken);
  assert.equal(fallbackCreated.status, 201);
  assert.equal((await fallbackCreated.json() as { strategy: string }).strategy, 'PLATFORM_USER_LOOKUP_FALLBACK');
  const managedUpdated = await fetch(`${root}/dml-policies/1/managed-fields/7`, {
    method: 'PUT', headers: mutationHeaders(cookie, session.csrfToken), body: JSON.stringify({ ...fallbackInput, rowVersion: '1' }),
  });
  assert.equal(managedUpdated.status, 200);
  assert.equal((await managedUpdated.json() as { strategy: string }).strategy, 'PLATFORM_USER_LOOKUP_FALLBACK');
  const managedDisabled = await postJson(`${root}/dml-policies/1/managed-fields/7/disable`, { rowVersion: '2' }, ORIGIN, cookie, session.csrfToken);
  assert.equal(managedDisabled.status, 200);
  const managedDeleted = await fetch(`${root}/dml-policies/1/managed-fields/7`, {
    method: 'DELETE', headers: mutationHeaders(cookie, session.csrfToken), body: JSON.stringify({ rowVersion: '3' }),
  });
  assert.equal(managedDeleted.status, 200);

  const unknownTool = await fetch(`${root}/tools/future_unknown_tool`, {
    method: 'PUT',
    headers: mutationHeaders(cookie, session.csrfToken),
    body: JSON.stringify({ enabled: true, remark: null, rowVersion: null }),
  });
  assert.equal(unknownTool.status, 400);
  assert.equal((await unknownTool.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code, 'MCP_ADMIN_INPUT_INVALID');

  const conflict = await fetch(`${root}/routes/1`, {
    method: 'PUT',
    headers: mutationHeaders(cookie, session.csrfToken),
    body: JSON.stringify({ ...routeInput(), rowVersion: '99' }),
  });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code, 'MCP_ADMIN_CONCURRENT_MODIFICATION');

  const system = await fetch(`${root}/system/status`, { headers: { Cookie: cookie } });
  assert.equal(system.status, 200);
  const systemText = await system.text();
  for (const marker of SECRET_MARKERS) assert.equal(systemText.includes(marker), false);
  assert.match(systemText, /CONNECTED_APP_CLIENT_ID_CONFIGURED/u);
  const readiness = JSON.parse(systemText).configured;
  assert.equal(readiness.wecomChannelEnabled, true);
  assert.equal(readiness.wecomChannelCredentialConfigured, true);
  assert.equal(systemText.includes('wecomClientToken'), false);

  const logout = await fetch(`${root}/auth/logout`, {
    method: 'POST',
    headers: mutationHeaders(cookie, session.csrfToken),
  });
  assert.equal(logout.status, 200);
  const afterLogout = await fetch(`${root}/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(afterLogout.status, 401);
});

test('Audit trace and payload routes are authenticated, non-conflicting, filtered, and payload-lazy', async (context) => {
  const traceAudit = auditRecord('1', {
    occurredAt: new Date(now), correlationId: 'corr-trace', channel: 'MCP', toolName: 'create_record',
    operation: 'CREATE', objectApiName: 'Lead', result: 'ERROR', outcome: 'FAILED', auditKind: 'MCP_TOOL_CALL',
    errorCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', auditIntegrityStatus: 'PARTIAL',
  });
  const payload: AuditPayloadEvidenceRecord = Object.freeze({
    id: '30', auditId: '1', salesforceApiCallId: null, auditEventId: null,
    payloadType: 'ERROR_RESPONSE', contentType: 'application/json', originalSizeBytes: '17', storedSizeBytes: 17,
    truncated: false, contentSha256: 'a'.repeat(64), safePayload: '{"error":"safe"}', createdAt: now,
  });
  const { safePayload: _safePayload, ...payloadMetadata } = payload;
  let receivedFilter: AuditFilter | undefined;
  const base = createRepositories();
  const audits: ControlPlaneRepositoriesWithAuditTrace['audits'] = Object.freeze({
    ...base.audits,
    getById: async (id: string) => id === '1' ? traceAudit : undefined,
    search: async (filter: AuditFilter) => {
      receivedFilter = filter;
      return page([traceAudit], filter.limit, filter.offset);
    },
  });
  const auditTraces: ControlPlaneRepositoriesWithAuditTrace['auditTraces'] = Object.freeze({
    ...base.auditTraces,
    listEvents: async (_auditId: string, { limit, offset }: Readonly<{ limit: number; offset: number }>) => page([], limit, offset),
    listSalesforceApiCalls: async (_auditId: string, { limit, offset }: Readonly<{ limit: number; offset: number }>) => page([], limit, offset),
    listPayloadEvidenceMetadata: async (_auditId: string, { limit, offset }: Readonly<{ limit: number; offset: number }>) => page([Object.freeze(payloadMetadata)], limit, offset),
    getPayloadEvidenceById: async (id: string) => id === payload.id ? payload : undefined,
  });
  const repositories: ControlPlaneRepositoriesWithAuditTrace = Object.freeze({
    ...base,
    audits,
    auditTraces,
  });
  const server = await startAdminApiServer(createOptions(PASSWORD, repositories));
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');

  assert.equal((await fetch(`${root}/audits/1/trace`)).status, 401);
  assert.equal((await fetch(`${root}/audit-payloads/30`)).status, 401);
  const login = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, ORIGIN);
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie);

  const filterResponse = await fetch(
    `${root}/audits?auditId=${traceAudit.publicAuditId}&outcome=FAILED&objectApiName=Lead&recordId=00Q1&auditKind=MCP_TOOL_CALL&auditIntegrityStatus=PARTIAL&limit=25&offset=0`,
    { headers: { Cookie: cookie } },
  );
  assert.equal(filterResponse.status, 200);
  assert.equal(receivedFilter?.auditId, traceAudit.publicAuditId);
  assert.equal(receivedFilter?.outcome, 'FAILED');
  assert.equal(receivedFilter?.objectApiName, 'Lead');
  assert.equal(receivedFilter?.recordId, '00Q1');
  assert.equal(receivedFilter?.auditKind, 'MCP_TOOL_CALL');
  assert.equal(receivedFilter?.auditIntegrityStatus, 'PARTIAL');

  const detail = await fetch(`${root}/audits/1`, { headers: { Cookie: cookie } });
  assert.equal(detail.status, 200);
  assert.equal((await detail.json() as AuditRecord).id, '1');
  const traceResponse = await fetch(`${root}/audits/1/trace`, { headers: { Cookie: cookie } });
  assert.equal(traceResponse.status, 200);
  const trace = await traceResponse.json() as Readonly<{
    audit: AuditRecord;
    payloadMetadata: readonly Readonly<Record<string, unknown>>[];
    firstFailure: Readonly<{ source: string }> | null;
  }>;
  assert.equal(trace.audit.id, '1');
  assert.equal(trace.firstFailure?.source, 'AUDIT_CALL');
  assert.equal(trace.payloadMetadata.length, 1);
  assert.equal('safePayload' in trace.payloadMetadata[0]!, false);

  const payloadResponse = await fetch(`${root}/audit-payloads/30`, { headers: { Cookie: cookie } });
  assert.equal(payloadResponse.status, 200);
  assert.equal((await payloadResponse.json() as AuditPayloadEvidenceRecord).safePayload, payload.safePayload);
  assert.equal((await fetch(`${root}/audits/999/trace`, { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(`${root}/audit-payloads/999`, { headers: { Cookie: cookie } })).status, 404);
});

test('identity route APIs expose filtered totals and copy-ready credentials only to an authenticated CSRF-protected Admin', async (context) => {
  const listCalls: IdentityRouteListOptions[] = [];
  const repositories = createRepositories(async (options) => {
    listCalls.push(options);
    return Object.freeze({ ...page([routeRecord({ ...routeInput(), id: '1', rowVersion: '1' })], options.limit, options.offset), total: 7 });
  });
  const server = await startAdminApiServer(createOptions(PASSWORD, repositories));
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');
  const login = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, ORIGIN);
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie);
  const session = await login.json() as Readonly<{ csrfToken: string }>;

  const list = await fetch(`${root}/routes?keyword=%20platform-a%20&limit=20&offset=0`, { headers: { Cookie: cookie } });
  assert.equal(list.status, 200);
  const listed = await list.json() as Readonly<{ total: number; items: readonly Readonly<{ credential: unknown }>[] }>;
  assert.equal(listed.total, 7);
  assert.equal(listed.items.length, 1);
  assert.ok(listed.items[0]?.credential);
  assert.equal(listCalls[0]?.keyword, 'platform-a');
  assert.equal(listCalls[0]?.limit, 20);

  const created = await postJson(`${root}/routes`, routeInput(), ORIGIN, cookie, session.csrfToken);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const creation = await created.json() as Readonly<{
    credential: Readonly<{ token: string; authorization: string; workBuddyJson: string }>;
    mcpEndpoint: Readonly<{ source: string }>;
  }>;
  assert.equal(creation.credential.token, TEST_USER_BOUND_TOKEN);
  assert.equal(creation.credential.authorization, `Bearer ${TEST_USER_BOUND_TOKEN}`);
  assert.equal(creation.mcpEndpoint.source, 'LOOPBACK_FALLBACK');
  const workBuddy = JSON.parse(creation.credential.workBuddyJson) as Readonly<{ mcpServers: Readonly<Record<string, unknown>> }>;
  assert.deepEqual(workBuddy, {
    mcpServers: {
      'enterprise-salesforce': {
        type: 'http',
        url: 'http://127.0.0.1:8080/mcp',
        headers: { Authorization: `Bearer ${TEST_USER_BOUND_TOKEN}` },
        disabled: false,
      },
    },
  });
  assert.equal(creation.credential.workBuddyJson.includes('X-Platform-User-Id'), false);

  const credential = await fetch(`${root}/routes/1/credential`, { headers: { Cookie: cookie } });
  assert.equal(credential.status, 200);
  assert.equal((await credential.text()).includes(TEST_USER_BOUND_TOKEN), true);
  const deniedCredential = await fetch(`${root}/routes/1/credential`);
  assert.equal(deniedCredential.status, 401);

  const regenerated = await postJson(`${root}/routes/1/credential/regenerate`, {
    credentialId: '1', credentialRowVersion: '1', routeRowVersion: '1',
  }, ORIGIN, cookie, session.csrfToken);
  assert.equal(regenerated.status, 200);
  const disabled = await postJson(`${root}/routes/1/disable`, { rowVersion: '1' }, ORIGIN, cookie, session.csrfToken);
  assert.equal(disabled.status, 200);
  const deleted = await fetch(`${root}/routes/1`, {
    method: 'DELETE',
    headers: mutationHeaders(cookie, session.csrfToken),
    body: JSON.stringify({ rowVersion: '2' }),
  });
  assert.equal(deleted.status, 200);
});

test('batch identity-route creation commits accepted rows and returns no plaintext token', async (context) => {
  const options = createOptions(PASSWORD, createRepositories());
  const server = await startAdminApiServer(options);
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');
  const login = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, ORIGIN);
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie);
  const session = await login.json() as Readonly<{ csrfToken: string }>;

  const empty = await postJson(`${root}/routes/batch`, { routes: [] }, ORIGIN, cookie, session.csrfToken);
  assert.equal(empty.status, 400);

  const payload = {
    routes: [
      { ...routeInput(), platformUserId: 'batch-one', userName: 'Batch One', salesforceUsername: 'one@example.invalid' },
      { ...routeInput(), platformUserId: 'batch-two', userName: 'Batch Two', salesforceUsername: 'two@example.invalid', remark: '备注' },
    ],
  };
  const batch = await postJson(`${root}/routes/batch`, payload, ORIGIN, cookie, session.csrfToken);
  assert.equal(batch.status, 200);
  const body = await batch.json() as Readonly<{
    committed: boolean;
    createdCount: number;
    rows: readonly Readonly<{ index: number; ok: boolean; platformUserId: string; credential?: unknown }>[];
  }>;
  assert.equal(body.committed, true);
  assert.equal(body.createdCount, 2);
  assert.equal(body.rows.length, 2);
  assert.ok(body.rows.every((row) => row.ok === true && row.credential !== undefined));
  assert.equal(JSON.stringify(body).includes('sfoa_ub1_'), false);

  const methodRejected = await fetch(`${root}/routes/batch`, {
    method: 'PUT', headers: mutationHeaders(cookie, session.csrfToken), body: JSON.stringify(payload),
  });
  assert.equal(methodRejected.status, 405);
});

test('batch verify reports PASS/FAIL per route, marks missing routes, and audits each live verification', async (context) => {
  const repositories = createRepositories();
  const baseAuditsAppend = repositories.audits.append;
  const appended: AuditWrite[] = [];
  const verifyRepositories: ControlPlaneRepositoriesWithAuditTrace = Object.freeze({
    ...repositories,
    identityRoutes: Object.freeze({
      ...repositories.identityRoutes,
      getById: async (id: string) => {
        if (id === '3') return undefined;
        return routeRecord({
          id,
          platformUserId: `platform-${id}`,
          userName: `Platform ${id}`,
          salesforceUsername: id === '1' ? 'user@example.invalid' : 'other@example.invalid',
          enabled: true,
          remark: null,
          rowVersion: '1',
        });
      },
    }),
    audits: Object.freeze({
      ...repositories.audits,
      append: async (event: AuditWrite) => {
        appended.push(event);
        return baseAuditsAppend(event);
      },
    }),
  });
  const usernames = ['user@example.invalid', 'wrong@example.invalid'];
  const identityRuntime = Object.freeze({
    redactionSecrets: Object.freeze([]),
    scopeFactory: Object.freeze({
      createForRoute: async () => {
        const username = usernames.shift();
        return Object.freeze({
          getConnection: async () => Object.freeze({ identity: async () => Object.freeze({ username }) }),
          close: async () => undefined,
        });
      },
    }),
  }) as unknown as IdentityRuntime;

  const base = createOptions(PASSWORD, verifyRepositories);
  const server = await startAdminApiServer({ ...base, identityRuntime });
  context.after(() => server.close());
  const root = server.baseUrl.href.replace(/\/$/u, '');
  const login = await postJson(`${root}/auth/login`, { username: ADMIN, password: PASSWORD }, ORIGIN);
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie);
  const session = await login.json() as Readonly<{ csrfToken: string }>;

  const verify = await postJson(`${root}/routes/batch-verify`, { ids: ['1', '2', '3'] }, ORIGIN, cookie, session.csrfToken);
  assert.equal(verify.status, 200);
  const body = await verify.json() as Readonly<{
    rows: readonly Readonly<{
      index: number;
      id: string;
      ok: boolean;
      verification?: Readonly<{ status: string; identityMatched: boolean }>;
      error?: Readonly<{ code: string }>;
    }>[];
  }>;
  assert.equal(body.rows.length, 3);
  assert.equal(body.rows[0]?.ok, true);
  assert.equal(body.rows[0]?.verification?.status, 'PASS');
  assert.equal(body.rows[1]?.ok, true);
  assert.equal(body.rows[1]?.verification?.status, 'FAIL');
  assert.equal(body.rows[1]?.verification?.identityMatched, false);
  assert.equal(body.rows[2]?.ok, false);
  assert.equal(body.rows[2]?.error?.code, 'MCP_CONTROL_PLANE_NOT_FOUND');
  const verifyAudits = appended.filter((event) => event.operation === 'VERIFY_IDENTITY_ROUTE');
  assert.equal(verifyAudits.length, 2);
  assert.deepEqual([...verifyAudits].map((event) => event.recordId).sort(), ['1', '2']);
});

function createOptions(password: string, repositories: ControlPlaneRepositoriesWithAuditTrace): StartAdminApiServerOptions {
  const config: AdminApiConfig = Object.freeze({
    bindHost: '127.0.0.1', port: 0, allowedOrigin: ORIGIN, username: ADMIN, password,
    accounts: Object.freeze([
      Object.freeze({ username: ADMIN, password, fullAccess: true, modules: Object.freeze([...ADMIN_MODULE_IDS]) }),
      SCOPED_ACCOUNT,
    ]),
    sessionSecret: 'session-signing-secret-that-is-at-least-thirty-two-characters',
    sessionTtlSeconds: 300, cookieSecure: false, cookieName: 'sfoa_admin', loginMaxAttempts: 5, loginWindowMs: 60_000,
    dshAllowedOrigins: Object.freeze(['*']),
    dshMaxAttachmentBytes: 1_048_576,
  });
  const upstream: UpstreamInventoryComparison = Object.freeze({ status: 'PASS', drift: Object.freeze([]) });
  const identityRuntime = Object.freeze({ redactionSecrets: Object.freeze([...SECRET_MARKERS]) }) as unknown as IdentityRuntime;
  const migrations: StartAdminApiServerOptions['migrations'] = Object.freeze([
    Object.freeze({
      version: '001_p5_control_plane',
      checksumSha256: 'a'.repeat(64),
      state: 'APPLIED',
      appliedAt: now,
    }),
  ]);
  const adminService: StartAdminApiServerOptions['adminService'] = {
    createIdentityRoute: async (input) => Object.freeze({
      route: routeRecord({ ...input, id: '1', rowVersion: '1' }),
      credential: credentialRecord(),
      token: TEST_USER_BOUND_TOKEN,
    }),
    batchCreateIdentityRoutes: async (inputs) => Object.freeze({
      committed: true,
      createdCount: inputs.length,
      rows: Object.freeze(inputs.map((input, index) => Object.freeze({
        index,
        platformUserId: input.platformUserId,
        salesforceUsername: input.salesforceUsername,
        ok: true,
        route: routeRecord({ ...input, id: String(index + 1), rowVersion: '1' }),
        credential: Object.freeze({
          id: `cred-${index + 1}`,
          status: 'ACTIVE' as const,
          tokenLast4: '1234',
          generatedAt: now,
          lastUsedAt: null,
          rowVersion: '1',
        }),
      }))),
    }),
    updateIdentityRoute: async (id, input) => {
      if (input.rowVersion === '99') {
        throw new ControlPlaneError('MCP_ADMIN_CONCURRENT_MODIFICATION', 'Refresh and retry.');
      }
      return routeRecord({ ...input, id, rowVersion: '2' });
    },
    disableIdentityRoute: async (id) => routeRecord({ ...routeInput(), id, enabled: false, rowVersion: '2' }),
    readIdentityCredential: async (id) => Object.freeze({
      route: routeRecord({ ...routeInput(), id, rowVersion: '1' }),
      credential: credentialRecord(id),
      token: TEST_USER_BOUND_TOKEN,
    }),
    regenerateIdentityCredential: async (id) => Object.freeze({
      route: routeRecord({ ...routeInput(), id, rowVersion: '1' }),
      credential: credentialRecord(id),
      token: TEST_USER_BOUND_TOKEN,
    }),
    deleteIdentityRoute: async () => undefined,
    updateTool: async () => {
      throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Unknown Tool cannot be enabled.');
    },
    createDmlPolicy: async (input) => dmlRecord({ ...input, id: '1', rowVersion: '1' }),
    updateDmlPolicy: async (id, input) => dmlRecord({ ...input, id, rowVersion: '2' }),
    disableDmlPolicy: async (id) => dmlRecord({
      id, objectApiName: 'Lead', allowCreate: true, allowUpdate: false, attachmentEnabled: false, enabled: false, remark: null, rowVersion: '2',
    }),
    createManagedDmlFieldRule: async (dmlPolicyId, input) => managedDmlFieldRecord({ ...input, dmlPolicyId, id: '7', rowVersion: '1' }),
    updateManagedDmlFieldRule: async (dmlPolicyId, id, input) => managedDmlFieldRecord({ ...input, dmlPolicyId, id, rowVersion: '2' }),
    disableManagedDmlFieldRule: async (dmlPolicyId, id) => managedDmlFieldRecord({
      dmlPolicyId, id, targetFieldApiName: 'Requested_By__c', strategy: 'PLATFORM_USER_LOOKUP',
      applyOnCreate: true, applyOnUpdate: false, lookupObjectApiName: 'Contact',
      lookupMatchFieldApiName: 'Platform_User_Id__c', enabled: false, remark: null, rowVersion: '3',
    }),
    deleteManagedDmlFieldRule: async () => undefined,
    updateDiagnostic: async (input) => diagnosticRecord({ ...input, rowVersion: '1' }),
    recordDiagnosticVerification: async () => diagnosticRecord({ rowVersion: '2' }),
    updateRuntimeSetting: async (key, value) => Object.freeze({ settingKey: key, settingValue: value, rowVersion: '1', updatedAt: now }),
    // DSH-02 registers. These delegate to the in-memory repositories so the HTTP contract
    // (status codes, envelopes, guards) is exercised end to end rather than asserted against a stub.
    listBusinessUnits: async (includeDisabled) =>
      includeDisabled ? repositories.businessUnits.list(true) : repositories.businessUnits.list(false),
    createBusinessUnit: async (input) => repositories.businessUnits.create(input),
    updateBusinessUnit: async (businessUnitApi, input) => repositories.businessUnits.update(businessUnitApi, input),
    deleteBusinessUnit: async (businessUnitApi, rowVersion) => repositories.businessUnits.delete(businessUnitApi, rowVersion),
    listPlatformUsers: async (options) => repositories.platformUsers.list(options),
    createPlatformUser: async (input) => repositories.platformUsers.create(input),
    updatePlatformUser: async (platformUserId, input) => repositories.platformUsers.update(platformUserId, input),
    deletePlatformUser: async (platformUserId, rowVersion) => repositories.platformUsers.delete(platformUserId, rowVersion),
    importPlatformUsers: async (csv) => {
      const rows = csv.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
      let created = 0;
      const errors: { line: number; message: string }[] = [];
      for (const [index, row] of rows.entries()) {
        const cells = row.split(',').map((cell) => cell.trim());
        const [platformUserId, userName, businessUnitApi] = cells;
        if (!platformUserId || !userName) {
          errors.push({ line: index + 1, message: 'platformUserId and userName are required.' });
          continue;
        }
        if (await repositories.platformUsers.getByPlatformUserId(platformUserId)) {
          errors.push({ line: index + 1, message: `${platformUserId} already exists.` });
          continue;
        }
        await repositories.platformUsers.create({
          platformUserId,
          userName,
          businessUnitApi: businessUnitApi && businessUnitApi !== '' ? businessUnitApi : null,
          enabled: true,
          source: 'MANUAL',
          remark: null,
        });
        created += 1;
      }
      return Object.freeze({ created, updated: 0, skipped: errors.length, errors: Object.freeze(errors) });
    },
  };
  return Object.freeze({
    config,
    store: Object.freeze({ repositories, health: async () => Object.freeze({ version: '8.4.0-test' }) }),
    adminService,
    identityRuntime,
    // The DSH surface has its own dedicated suite (`dsh-scenarios.test.ts`); this harness only has
    // to satisfy the option so the Admin routes stay independently testable.
    dsh: Object.freeze({
      service: new DshScenarioService(Object.freeze({
        repositories,
        transaction: async <T>(work: (repos: ControlPlaneRepositoriesWithAuditTrace) => Promise<T>): Promise<T> => work(repositories),
      })),
      platformIdentityHeaders: Object.freeze(['x-sfoa-platform-user']),
      authMode: 'internal_bearer' as const,
      allowedOrigins: Object.freeze(['*']),
      maxAttachmentBytes: 1_048_576,
    }),
    upstream,
    migrations,
    system: Object.freeze({
      adminVersion: '0.1.0-p6', mcpServerVersion: '0.1.0-p5', salesforceApiVersion: 'LATEST_PER_FRESH_CONNECTION',
      providerVersions: Object.freeze([{ name: '@salesforce/mcp-provider-dx-core', version: '0.10.0' }]),
      runtimeMode: 'mysql', salesforceInstanceHost: 'example.my.salesforce.com', connectedAppConfigured: true,
      jwtPrivateKeyConfigured: true, mcpClientTokenConfigured: true, wecomChannelEnabled: true, wecomChannelCredentialConfigured: true, mcpEndpoint: 'http://127.0.0.1:8080/mcp',
      identityCredentialEncryptionKeyConfigured: true,
      mcpPublicEndpoint: Object.freeze({ url: 'http://127.0.0.1:8080/mcp', source: 'LOOPBACK_FALLBACK', warning: '仅限本机' }),
      readOnlyRuntimeSettings: Object.freeze({ CONNECTED_APP_CLIENT_ID_CONFIGURED: true }),
      phases: Object.freeze({ P0: 'PASS', P1: 'PASS', P2: 'PASS', P3: 'PASS', P4: 'PARTIAL', P5: 'PARTIAL' }),
      buildPhase: 'P6-ID-01',
      capabilities: Object.freeze(['USER_BOUND_CREDENTIAL', 'IDENTITY_ROUTE_SEARCH', 'IDENTITY_ROUTE_PERMANENT_DELETE']),
    }),
    auditPersistenceHealth: () => Object.freeze({
      status: 'UP',
      failureCount: 0,
      lastFailureAt: null,
      lastDropAt: null,
      queueDepth: 0,
      queueCapacity: 0,
      enqueuedSnapshots: 0,
      persistedSnapshots: 0,
      droppedSnapshots: 0,
      writerFailureCount: 0,
      queueFullCount: 0,
      lastSuccessAt: null,
      writerState: 'SYNCHRONOUS',
    }),
    probeMcpHealth: async () => Object.freeze({ status: 'UP', auditPersistence: Object.freeze({ status: 'UP', failureCount: 0 }) }),
  });
}

function createRepositories(
  routeList?: (options: IdentityRouteListOptions) => Promise<TotalPage<IdentityRouteRecord>>,
): ControlPlaneRepositoriesWithAuditTrace {
  let auditId = 0;
  return Object.freeze({
    identityRoutes: {
      list: routeList ?? (async ({ limit, offset }) => totalPage([], limit, offset)),
      countActive: async () => 0,
      getById: async () => undefined,
      getByPlatformUserId: async () => undefined,
      findActiveByPlatformUserId: async () => undefined,
      listActiveSalesforceUsernames: async () => Object.freeze([]),
      create: async (input) => routeRecord({ ...input, id: '1', rowVersion: '1' }),
      update: async (id, input) => routeRecord({ ...input, id, rowVersion: '2' }),
      disable: async (id) => routeRecord({ ...routeInput(), id, enabled: false, rowVersion: '2' }),
      delete: async () => undefined,
    },
    identityCredentials: {
      getById: async () => credentialRecord(),
      getByTokenHash: async () => credentialRecord(),
      getActiveByRouteId: async (identityRouteId) => credentialRecord(identityRouteId),
      listActiveByRouteIds: async (identityRouteIds) => Object.freeze(
        identityRouteIds.map((identityRouteId) => credentialRecord(identityRouteId)),
      ),
      listByRouteId: async (identityRouteId) => Object.freeze([credentialRecord(identityRouteId)]),
      create: async (input) => credentialRecord(input.identityRouteId),
      revoke: async (id) => Object.freeze({ ...credentialRecord(), id, status: 'REVOKED' as const, tokenCiphertext: null, revokedAt: now }),
      markLastUsed: async () => undefined,
      deleteByRouteId: async () => undefined,
    },
    tools: {
      list: async ({ limit, offset }) => page<ToolControlRecord>([], limit, offset),
      countEnabled: async () => 0,
      getByName: async () => undefined,
      listEnabledNames: async () => Object.freeze([]),
      createIfAbsent: async (toolName, enabled, remark) => toolRecord(toolName, enabled, remark),
      update: async (toolName, input) => toolRecord(toolName, input.enabled, input.remark),
    },
    dmlPolicies: {
      list: async ({ limit, offset }) => page<DmlPolicyRecord>([], limit, offset),
      countEnabled: async () => 0,
      getById: async () => undefined,
      getByObjectApiName: async () => undefined,
      listEnabled: async () => Object.freeze([]),
      create: async (input) => dmlRecord({ ...input, id: '1', rowVersion: '1' }),
      update: async (id, input) => dmlRecord({ ...input, id, rowVersion: '2' }),
      disable: async (id) => dmlRecord({ id, objectApiName: 'Lead', allowCreate: true, allowUpdate: false, attachmentEnabled: false, enabled: false, remark: null, rowVersion: '2' }),
    },
    attachmentStaging: {
      create: async (input) => { throw new Error('not used'); },
      getByRef: async () => undefined,
      claimUpload: async () => { throw new Error('not used'); },
      releaseUpload: async () => { throw new Error('not used'); },
      markOutcomeUnknown: async () => { throw new Error('not used'); },
      markBytesRemoved: async () => { throw new Error('not used'); },
      markConsumed: async () => { throw new Error('not used'); },
      markFailed: async () => { throw new Error('not used'); },
      markExpired: async () => { throw new Error('not used'); },
      listExpired: async () => Object.freeze([]),
      listStagedByOwner: async () => Object.freeze([]),
      deleteById: async () => undefined,
    },
    managedDmlFieldRules: {
      listByDmlPolicyId: async (_dmlPolicyId, { limit, offset }) => page([], limit, offset),
      getById: async () => undefined,
      listEnabledByDmlPolicyIds: async () => Object.freeze([]),
      create: async () => { throw new Error('not used'); },
      update: async () => { throw new Error('not used'); },
      disable: async () => { throw new Error('not used'); },
      delete: async () => undefined,
    },
    diagnostic: {
      get: async () => diagnosticRecord({ rowVersion: '1' }),
      upsert: async (input) => diagnosticRecord({ ...input, rowVersion: '1' }),
      recordVerification: async () => diagnosticRecord({ rowVersion: '2' }),
    },
    runtimeSettings: {
      list: async () => Object.freeze([]),
      get: async () => undefined,
      upsert: async (settingKey, settingValue) => Object.freeze({ settingKey, settingValue, rowVersion: '1', updatedAt: now }),
    },
    audits: {
      append: async (event: AuditWrite) => auditRecord(String(++auditId), event),
      getById: async () => undefined,
      search: async (filter) => page<AuditRecord>([], filter.limit, filter.offset),
      countSince: async () => Object.freeze({ total: 0, pass: 0, blocked: 0, error: 0, unknown: 0 }),
    },
    dshScenarios: createDshScenarioRepository(),
    businessUnits: createBusinessUnitRepository(),
    platformUsers: createPlatformUserRepository(),
    auditTraces: {
      createCall: async (input) => auditRecord(String(++auditId), { ...input, channel: 'MCP', auditKind: 'MCP_TOOL_CALL' }),
      getByPublicAuditId: async () => undefined,
      createEvent: async () => { throw new Error('not used'); },
      listEvents: async (_auditId, { limit, offset }) => page([], limit, offset),
      createSalesforceApiCall: async () => { throw new Error('not used'); },
      listSalesforceApiCalls: async (_auditId, { limit, offset }) => page([], limit, offset),
      createPayloadEvidence: async () => { throw new Error('not used'); },
      listPayloadEvidenceMetadata: async (_auditId, { limit, offset }) => page([], limit, offset),
      listPayloadEvidence: async (_auditId, { limit, offset }) => page([], limit, offset),
      getPayloadEvidenceById: async () => undefined,
    },
  });
}

/**
 * The Admin route suite never creates a scenario; every method asserts that, so a DSH regression
 * cannot hide behind a permissive stub here.
 */
function createDshScenarioRepository(): DshScenarioRepository {
  const unused = async (): Promise<never> => { throw new Error('DSH scenario repository is not used by the Admin route suite.'); };
  return Object.freeze({
    listVisible: async () => Object.freeze([]),
    listDeletedIds: async () => Object.freeze([]),
    getById: async () => undefined,
    getByIdForUpdate: async () => undefined,
    insert: unused,
    update: unused,
    listScopes: async () => new Map(),
    listFiles: async () => Object.freeze([]),
    getFile: async () => undefined,
    insertFile: unused,
    deleteFile: unused,
    deleteFilesForScenario: async () => 0,
  });
}

/**
 * The Admin route suite never touches business units or platform users; both stubs answer empty so
 * that a DSH identity resolution cannot silently succeed on fabricated data.
 */
function createBusinessUnitRepository(): BusinessUnitRepository {
  const unused = async (): Promise<never> => { throw new Error('Business units are not used by the Admin route suite.'); };
  return Object.freeze({
    list: async () => Object.freeze([]),
    getByApi: async () => undefined,
    findExistingApis: async () => Object.freeze([]),
    create: unused,
    update: unused,
    delete: unused,
    countScenarioReferences: async () => 0,
    countUserReferences: async () => 0,
  });
}

function createPlatformUserRepository(): PlatformUserRepository {
  const unused = async (): Promise<never> => { throw new Error('Platform users are not used by the Admin route suite.'); };
  return Object.freeze({
    list: async (options: Readonly<{ limit: number; offset: number }>) => Object.freeze({
      items: Object.freeze([]),
      total: 0,
      limit: options.limit,
      offset: options.offset,
      count: 0,
      hasMore: false,
      nextOffset: null,
    }),
    getByPlatformUserId: async () => undefined,
    create: unused,
    update: unused,
    delete: unused,
  });
}

function routeInput(): Readonly<{
  platformUserId: string; userName: string; salesforceUsername: string; enabled: boolean;
  canManageDshScenarios: boolean; remark: null;
}> {
  return Object.freeze({
    platformUserId: 'platform-user-a', userName: 'Platform User A', salesforceUsername: 'user@example.invalid',
    enabled: true, canManageDshScenarios: false, remark: null,
  });
}

function routeRecord(input: Readonly<{
  id: string; platformUserId: string; userName: string; salesforceUsername: string; enabled: boolean;
  canManageDshScenarios?: boolean; remark: string | null; rowVersion: string;
}>): IdentityRouteRecord {
  return Object.freeze({ ...input, canManageDshScenarios: input.canManageDshScenarios ?? false, createdAt: now, updatedAt: now });
}

function dmlRecord(input: Readonly<{
  id: string; objectApiName: string; allowCreate: boolean; allowUpdate: boolean; attachmentEnabled: boolean; enabled: boolean; remark: string | null; rowVersion: string;
}>): DmlPolicyRecord {
  return Object.freeze({ ...input, createdAt: now, updatedAt: now });
}

function managedDmlFieldRecord(input: Readonly<{
  id: string;
  dmlPolicyId: string;
  targetFieldApiName: string;
  strategy: 'PLATFORM_USER_LOOKUP' | 'PLATFORM_USER_LOOKUP_FALLBACK' | 'AI_CREATED_MARKER';
  applyOnCreate: boolean;
  applyOnUpdate: boolean;
  lookupObjectApiName: string | null;
  lookupMatchFieldApiName: string | null;
  enabled: boolean;
  remark: string | null;
  rowVersion: string;
}>): ManagedDmlFieldRuleRecord {
  return Object.freeze({ ...input, createdAt: now, updatedAt: now });
}

function diagnosticRecord(input: Readonly<{
  salesforceUsername?: string; enabled?: boolean; testMetadataType?: string | null; testMetadataFullName?: string | null; rowVersion: string;
}>): DiagnosticConfigRecord {
  return Object.freeze({
    id: '1', salesforceUsername: input.salesforceUsername ?? 'diagnostic@example.invalid', enabled: input.enabled ?? true,
    verificationStatus: 'NOT_VERIFIED', lastVerifiedAt: null, lastErrorCode: null, lastErrorMessageSafe: null,
    testMetadataType: input.testMetadataType ?? 'ApexClass', testMetadataFullName: input.testMetadataFullName ?? 'SafeClass',
    rowVersion: input.rowVersion, createdAt: now, updatedAt: now,
  });
}

function toolRecord(toolName: string, enabled: boolean, remark: string | null): ToolControlRecord {
  return Object.freeze({ id: '1', toolName, enabled, remark, rowVersion: '1', createdAt: now, updatedAt: now });
}

function auditRecord(id: string, event: AuditWrite): AuditRecord {
  return Object.freeze({
    id,
    publicAuditId: event.publicAuditId ?? `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
    auditKind: event.auditKind ?? (event.channel === 'ADMIN'
      ? 'ADMIN_ACTION'
      : event.operation === 'BUNTU_TOKEN_VALIDATE' ? 'IDENTITY_VALIDATION' : 'RUNTIME_EVENT'),
    occurredAt: event.occurredAt.toISOString(),
    startedAt: event.startedAt?.toISOString() ?? null,
    completedAt: event.completedAt?.toISOString() ?? null,
    correlationId: event.correlationId, channel: event.channel,
    clientId: event.clientId ?? null, actorAdmin: event.actorAdmin ?? null, platformUserId: event.platformUserId ?? null,
    salesforceUsername: event.salesforceUsername ?? null, executionRole: event.executionRole ?? null,
    identitySource: event.identitySource ?? null, identityCredentialId: event.identityCredentialId ?? null,
    toolName: event.toolName ?? null, operation: event.operation ?? null, objectApiName: event.objectApiName ?? null,
    recordId: event.recordId ?? null, result: event.result, outcome: event.outcome ?? null, errorCode: event.errorCode ?? null,
    errorMessageSafe: event.errorMessageSafe ?? null,
    auditIntegrityStatus: event.auditIntegrityStatus ?? 'PARTIAL',
    durationMs: event.durationMs ?? null, requestSummary: event.requestSummary ?? null,
    responseSummary: event.responseSummary ?? null, createdAt: now,
  });
}

function page<T>(items: readonly T[], limit: number, offset: number): Page<T> {
  return Object.freeze({ items: Object.freeze([...items]), limit, offset, count: items.length, hasMore: false, nextOffset: null });
}

function totalPage<T>(items: readonly T[], limit: number, offset: number): Page<T> & Readonly<{ total: number }> {
  return Object.freeze({ ...page(items, limit, offset), total: items.length });
}

function credentialRecord(identityRouteId = '1'): IdentityCredentialRecord {
  return Object.freeze({
    id: '1', identityRouteId, credentialType: 'USER_BOUND', tokenHash: 'a'.repeat(64),
    tokenCiphertext: 'v1.test.test.test', tokenLast4: 'aaaa', status: 'ACTIVE', generatedAt: now,
    lastUsedAt: null, revokedAt: null, rowVersion: '1', createdAt: now, updatedAt: now,
  });
}

function mutationHeaders(cookie: string, csrf: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie, 'X-SFoA-CSRF-Token': csrf };
}

async function postJson(
  url: string,
  body: unknown,
  origin: string,
  cookie?: string,
  csrf?: string,
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: origin };
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers['X-SFoA-CSRF-Token'] = csrf;
  return fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
}

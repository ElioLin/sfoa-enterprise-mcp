import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  ADMIN_MODULE_IDS,
  DshScenarioService,
  type IdentityRouteRecord,
  type ControlPlaneRepositoriesWithAuditTrace,
} from '@sfoa/control-plane';
import { InMemoryControlPlaneStore } from '@sfoa/control-plane/testing';
import type { IdentityRuntime } from '@sfoa/identity-runtime';
import type { BuntuTokenValidator, BuntuValidationResult, UpstreamInventoryComparison } from '@sfoa/mcp-server';
import type { AdminAccount, AdminApiConfig } from '../config.js';
import { startAdminApiServer, type StartAdminApiServerOptions } from '../http-server.js';

/**
 * DSH-01 acceptance tests over the real HTTP surface.
 *
 * Everything below runs through `startAdminApiServer` and the production `DshScenarioService`
 * backed by the shared in-memory repository, so the version arithmetic, permission gate, CORS and
 * multipart parser under test are the same code paths a deployed build uses. Only the Buntu
 * validate-token call and MySQL are replaced.
 */

const ORIGIN = 'http://127.0.0.1:5173';
const ADMIN = 'bootstrap-admin';
const PASSWORD = 'correct horse battery staple';
const SCOPED = 'scoped-auditor';
const SCOPED_PASSWORD = 'scoped horse battery staple';

/** token -> platform user. A token absent from this map is rejected, like a real 401 upstream. */
const BUNTU_TOKENS: Readonly<Record<string, string>> = Object.freeze({
  'buntu-manager': 'platform-manager',
  'buntu-normal': 'platform-normal',
  'buntu-disabled-route': 'platform-disabled',
  // DSH-02: business-unit members. `buntu-c` is a platform user with a profile and no identity
  // route at all — the non-Salesforce case this feature exists to admit.
  'buntu-a': 'platform-a',
  'buntu-b': 'platform-b',
  'buntu-c': 'platform-c',
  'buntu-void': 'platform-void',
  'buntu-dormant': 'platform-dormant',
  // DSH-02.2: callers with no roster profile at all, used by the self-registration test. Each one
  // needs its own token because a registration is a one-way write per platform user.
  'buntu-self': 'platform-self',
  'buntu-self-blank': 'platform-self-blank',
  'buntu-self-race': 'platform-self-race',
  'buntu-self-dormant': 'platform-self-dormant',
});

class FakeBuntuValidator implements BuntuTokenValidator {
  public readonly calls: string[] = [];

  public async validate(rawToken: string): Promise<BuntuValidationResult> {
    this.calls.push(rawToken);
    const userId = BUNTU_TOKENS[rawToken];
    const validatedAt = new Date().toISOString();
    return userId
      ? Object.freeze({ valid: true, userId, httpStatus: 200, durationMs: 1, validatedAt, upstreamSuccess: true })
      : Object.freeze({
          valid: false,
          httpStatus: 401,
          durationMs: 1,
          validatedAt,
          errorCode: 'MCP_BUNTU_TOKEN_INVALID' as const,
        });
  }
}

type Harness = Readonly<{
  server: Awaited<ReturnType<typeof startAdminApiServer>>;
  store: InMemoryControlPlaneStore;
  validator: FakeBuntuValidator;
  root: string;
}>;

async function startHarness(): Promise<Harness> {
  const store = new InMemoryControlPlaneStore();
  const manager = await createRoute(store, 'platform-manager', 'manager@example.invalid');
  await grantScenarioPermission(store, manager, true);
  await createRoute(store, 'platform-normal', 'normal@example.invalid');
  const granted = await grantScenarioPermission(
    store,
    await createRoute(store, 'platform-disabled', 'disabled@example.invalid'),
    true,
  );
  await disableRoute(store, granted);

  const validator = new FakeBuntuValidator();
  const server = await startAdminApiServer(createOptions(store, validator));
  return Object.freeze({ server, store, validator, root: server.baseUrl.href.replace(/\/$/u, '').replace('/admin/api', '') });
}

function createOptions(
  store: InMemoryControlPlaneStore,
  validator: BuntuTokenValidator,
): StartAdminApiServerOptions {
  const repositories: ControlPlaneRepositoriesWithAuditTrace = store.repositories;
  const config: AdminApiConfig = Object.freeze({
    bindHost: '127.0.0.1',
    port: 0,
    allowedOrigin: ORIGIN,
    username: ADMIN,
    password: PASSWORD,
    accounts: Object.freeze<AdminAccount[]>([
      Object.freeze({ username: ADMIN, password: PASSWORD, fullAccess: true, modules: Object.freeze([...ADMIN_MODULE_IDS]) }),
      // A scoped Console account that does NOT hold the standard-scenario module.
      Object.freeze({
        username: SCOPED,
        password: SCOPED_PASSWORD,
        fullAccess: false,
        modules: Object.freeze(['audit'] as const),
      }),
    ]),
    sessionSecret: 'session-signing-secret-that-is-at-least-thirty-two-characters',
    sessionTtlSeconds: 300,
    cookieSecure: false,
    cookieName: 'sfoa_admin',
    loginMaxAttempts: 5,
    loginWindowMs: 60_000,
    dshAllowedOrigins: Object.freeze(['*']),
    dshMaxAttachmentBytes: 1_048_576,
  });
  const upstream: UpstreamInventoryComparison = Object.freeze({ status: 'PASS', drift: Object.freeze([]) });
  const identityRuntime = Object.freeze({ redactionSecrets: Object.freeze([]) }) as unknown as IdentityRuntime;
  const migrations: StartAdminApiServerOptions['migrations'] = Object.freeze([
    Object.freeze({
      version: '018_dsh_standard_scenarios',
      checksumSha256: 'b'.repeat(64),
      state: 'APPLIED',
      appliedAt: '2026-01-01T00:00:00.000Z',
    }),
  ]);
  return Object.freeze({
    config,
    store: Object.freeze({ repositories, health: async () => Object.freeze({ version: '8.4.0-test' }) }),
    // The DSH surface never reaches the Admin service; a frozen empty double keeps the type honest.
    adminService: Object.freeze({}) as unknown as StartAdminApiServerOptions['adminService'],
    identityRuntime,
    dsh: Object.freeze({
      service: new DshScenarioService(store),
      buntuValidator: validator,
      platformIdentityHeaders: Object.freeze(['x-sfoa-platform-user']),
      authMode: 'internal_bearer' as const,
      clientToken: 'mcp-client-token-for-tests',
      allowedOrigins: Object.freeze(['*']),
      maxAttachmentBytes: 1_048_576,
    }),
    upstream,
    migrations,
    system: Object.freeze({
      adminVersion: '0.1.0-dsh', mcpServerVersion: '0.1.0-p5', salesforceApiVersion: 'LATEST_PER_FRESH_CONNECTION',
      providerVersions: Object.freeze([]),
      runtimeMode: 'mysql', salesforceInstanceHost: 'example.my.salesforce.com',
      connectedAppConfigured: true, jwtPrivateKeyConfigured: true, mcpClientTokenConfigured: true,
      mcpEndpoint: 'http://127.0.0.1:8080/mcp',
      mcpPublicEndpoint: Object.freeze({ url: 'http://127.0.0.1:8080/mcp', source: 'LOOPBACK_FALLBACK', warning: null }),
      identityCredentialEncryptionKeyConfigured: true,
      readOnlyRuntimeSettings: Object.freeze({}),
      phases: Object.freeze({ P0: 'PASS', P1: 'PASS', P2: 'PASS', P3: 'PASS', P4: 'PASS', P5: 'PASS' }),
      buildPhase: 'DSH-01',
      capabilities: Object.freeze(['DSH_STANDARD_SCENARIOS']),
    }),
    auditPersistenceHealth: () => Object.freeze({
      status: 'UP', failureCount: 0, lastFailureAt: null, lastDropAt: null, queueDepth: 0, queueCapacity: 0,
      enqueuedSnapshots: 0, persistedSnapshots: 0, droppedSnapshots: 0, writerFailureCount: 0, queueFullCount: 0,
      lastSuccessAt: null, writerState: 'SYNCHRONOUS',
    }),
    probeMcpHealth: async () => Object.freeze({ status: 'UP' }),
  });
}

async function createRoute(store: InMemoryControlPlaneStore, platformUserId: string, salesforceUsername: string): Promise<IdentityRouteRecord> {
  return store.repositories.identityRoutes.create({
    platformUserId,
    userName: platformUserId,
    salesforceUsername,
    enabled: true,
    remark: null,
  });
}

async function grantScenarioPermission(
  store: InMemoryControlPlaneStore,
  route: IdentityRouteRecord,
  value: boolean,
): Promise<IdentityRouteRecord> {
  return store.repositories.identityRoutes.update(route.id, {
    platformUserId: route.platformUserId,
    userName: route.userName,
    salesforceUsername: route.salesforceUsername,
    enabled: route.enabled,
    canManageDshScenarios: value,
    remark: route.remark,
    rowVersion: route.rowVersion,
  });
}

async function disableRoute(store: InMemoryControlPlaneStore, route: IdentityRouteRecord): Promise<void> {
  await store.repositories.identityRoutes.disable(route.id, route.rowVersion);
}

function authHeaders(token: string): Readonly<Record<string, string>> {
  return Object.freeze({ Authorization: `Bearer ${token}` });
}

async function jsonRequest(
  root: string,
  path: string,
  init: Readonly<{ method?: string; token?: string; body?: unknown; headers?: Readonly<Record<string, string>> }> = {},
): Promise<Response> {
  return fetch(`${root}/api/dsh${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.token ? authHeaders(init.token) : {}),
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

test('DSH-01 permission chain: an ungranted route reads the catalogue but is refused every write', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());

  // Read path: no credential at all still answers, with auth.authenticated = false.
  const anonymous = await jsonRequest(harness.root, '/scenarios');
  assert.equal(anonymous.status, 200);
  const anonymousBody = await anonymous.json() as Readonly<{
    auth: Readonly<{ authenticated: boolean; canManageStandardScenario: boolean; platformUserId: string | null }>;
    scenarios: readonly unknown[];
    deletedScenarioIds: readonly string[];
  }>;
  assert.deepEqual(anonymousBody.auth, {
    authenticated: false, platformUserId: null, crmUsername: null, canManageStandardScenario: false,
    businessUnitApi: null, businessUnitLabel: null,
  });
  assert.deepEqual(anonymousBody.scenarios, []);
  assert.deepEqual(anonymousBody.deletedScenarioIds, []);

  // A rejected token is still a read: 200 with authenticated=false, never a 401.
  const rejected = await jsonRequest(harness.root, '/scenarios', { token: 'not-a-buntu-token' });
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json() as Readonly<{ auth: Readonly<{ authenticated: boolean }> }>).auth.authenticated, false);

  // Priority 1: the Buntu token resolves the platform user through the route table.
  const permission = await jsonRequest(harness.root, '/scenarios/permission', { token: 'buntu-normal' });
  assert.equal(permission.status, 200);
  assert.deepEqual(await permission.json(), {
    authenticated: true,
    platformUserId: 'platform-normal',
    crmUsername: 'normal@example.invalid',
    canManageStandardScenario: false,
    businessUnitApi: null,
    businessUnitLabel: null,
  });

  const scenario = { scenarioId: 'lead-triage', title: '商机跟进', description: '标准商机跟进场景', scenarioPayload: {} };
  for (const [method, path, body] of [
    ['POST', '/scenarios', scenario],
    ['PUT', '/scenarios/lead-triage', { description: 'try to edit' }],
    ['DELETE', '/scenarios/lead-triage', undefined],
    ['POST', '/scenarios/lead-triage/attachments', { fileName: 'a.txt', mimeType: 'text/plain', contentBase64: 'YQ==' }],
  ] as const) {
    const response = await jsonRequest(harness.root, path, {
      method,
      token: 'buntu-normal',
      ...(body === undefined ? {} : { body }),
    });
    assert.equal(response.status, 403, `${method} ${path} must be refused`);
    const error = await response.json() as Readonly<{ error: Readonly<{ code: string }> }>;
    assert.equal(error.error.code, 'DSH_SCENARIO_PERMISSION_DENIED');
  }

  // Granting the bit on the same route is the whole switch: the next request is allowed.
  const route = await harness.store.repositories.identityRoutes.getByPlatformUserId('platform-normal');
  assert.ok(route);
  await grantScenarioPermission(harness.store, route, true);
  assert.deepEqual(await (await jsonRequest(harness.root, '/scenarios/permission', { token: 'buntu-normal' })).json(), {
    authenticated: true,
    platformUserId: 'platform-normal',
    crmUsername: 'normal@example.invalid',
    canManageStandardScenario: true,
    businessUnitApi: null,
    businessUnitLabel: null,
  });
  const created = await jsonRequest(harness.root, '/scenarios', { method: 'POST', token: 'buntu-normal', body: scenario });
  assert.equal(created.status, 201);

  // A disabled route grants nothing even though its capability bit is still set.
  assert.deepEqual(await (await jsonRequest(harness.root, '/scenarios/permission', { token: 'buntu-disabled-route' })).json(), {
    authenticated: false,
    platformUserId: null,
    crmUsername: null,
    canManageStandardScenario: false,
    businessUnitApi: null,
    businessUnitLabel: null,
  });
});

test('DSH-01 standard scenarios: server-owned version, forced markers, attachment bump and soft delete', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());
  const token = 'buntu-manager';

  const created = await jsonRequest(harness.root, '/scenarios', {
    method: 'POST',
    token,
    body: {
      scenarioId: 'account-review',
      title: '客户年度回顾',
      category: '客户经营',
      description: '按客户汇总年度机会与交付情况。',
      scenarioPayload: {
        pinnedSkills: ['crm-account-brief'],
        welcomeMessage: '我来帮你完成客户年度回顾。',
        inputDraft: '请回顾 {{accountName}} 的年度情况',
        prePinnedContext: { objectApiName: 'Account' },
        // A client that tries to mark its own scenario editable must not win.
        sourceType: 'LOCAL',
        readonlyForNormalUser: false,
      },
      // version/revision are server-owned; a body that carries them is rejected by strict schema.
      version: '9.9.9',
    },
  });
  assert.equal(created.status, 400, 'a body that tries to set version must be rejected');

  const first = await jsonRequest(harness.root, '/scenarios', {
    method: 'POST',
    token,
    body: {
      scenarioId: 'account-review',
      title: '客户年度回顾',
      category: '客户经营',
      description: '按客户汇总年度机会与交付情况。',
      scenarioPayload: {
        pinnedSkills: ['crm-account-brief'],
        welcomeMessage: '我来帮你完成客户年度回顾。',
        inputDraft: '请回顾 {{accountName}} 的年度情况',
        prePinnedContext: { objectApiName: 'Account' },
        sourceType: 'LOCAL',
        readonlyForNormalUser: false,
      },
    },
  });
  assert.equal(first.status, 201);
  const createdScenario = (await first.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(createdScenario.version, '1.0.0');
  assert.equal(createdScenario.revision, 1);
  assert.equal(createdScenario.status, 'PUBLISHED');
  assert.equal(createdScenario.createdByPlatformUid, 'platform-manager');
  assert.equal(createdScenario.createdByCrmUser, 'manager@example.invalid');
  assert.equal((createdScenario.scenarioPayload as Readonly<{ sourceType: string }>).sourceType, 'COMPANY_STANDARD');
  assert.equal((createdScenario.scenarioPayload as Readonly<{ readonlyForNormalUser: boolean }>).readonlyForNormalUser, true);

  const second = await jsonRequest(harness.root, '/scenarios/account-review', {
    method: 'PUT', token, body: { description: '按客户汇总年度机会、交付与风险。' },
  });
  assert.equal(second.status, 200);
  const edited = (await second.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(edited.version, '1.0.1');
  assert.equal(edited.revision, 2);
  assert.equal(edited.description, '按客户汇总年度机会、交付与风险。');
  assert.equal(edited.title, '客户年度回顾', 'omitted fields keep their value');

  const third = await jsonRequest(harness.root, '/scenarios/account-review', {
    method: 'PUT', token, body: { title: '客户年度回顾（标准版）' },
  });
  assert.equal(third.status, 200);
  const editedAgain = (await third.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(editedAgain.version, '1.0.2');
  assert.equal(editedAgain.revision, 3);

  // A client-supplied revision is not accepted either.
  const revisionInjection = await jsonRequest(harness.root, '/scenarios/account-review', {
    method: 'PUT', token, body: { revision: 42 },
  });
  assert.equal(revisionInjection.status, 400);

  // Attachment upload: bytes + digest + a version/revision step, exactly like an edit.
  const content = Buffer.from('季度回顾模板 v1', 'utf8');
  const upload = await jsonRequest(harness.root, '/scenarios/account-review/attachments', {
    method: 'POST',
    token,
    body: {
      fileName: '季度回顾模板.txt',
      mimeType: 'text/plain',
      contentBase64: content.toString('base64'),
      sha256: sha256(content),
    },
  });
  assert.equal(upload.status, 201);
  const uploadBody = await upload.json() as Readonly<{
    scenario: DshScenarioBody;
    attachment: Readonly<{ attachmentId: string; downloadUrl: string; fileName: string; fileSize: number; sha256: string }>;
  }>;
  assert.equal(uploadBody.scenario.version, '1.0.3');
  assert.equal(uploadBody.scenario.revision, 4);
  assert.equal(uploadBody.scenario.presetAttachments.length, 1);
  assert.equal(uploadBody.attachment.fileSize, content.length);
  assert.equal(uploadBody.attachment.sha256, sha256(content));
  assert.match(uploadBody.attachment.downloadUrl, /^\/api\/dsh\/scenarios\/account-review\/attachments\/att_[a-f0-9]{32}$/u);

  // The catalogue the plugin reads carries the attachment metadata and the new revision.
  const list = await jsonRequest(harness.root, '/scenarios', { token });
  const listBody = await list.json() as Readonly<{
    auth: Readonly<{ canManageStandardScenario: boolean }>;
    scenarios: readonly DshScenarioBody[];
  }>;
  assert.equal(listBody.auth.canManageStandardScenario, true);
  assert.equal(listBody.scenarios.length, 1);
  assert.equal(listBody.scenarios[0]?.revision, 4);
  assert.equal(listBody.scenarios[0]?.presetAttachments.length, 1);

  // Download: bytes, declared type and an explicit filename.
  const download = await fetch(`${harness.root}${uploadBody.attachment.downloadUrl}`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'text/plain');
  assert.match(download.headers.get('content-disposition') ?? '', /^attachment; filename="[^"]+"; filename\*=UTF-8''/u);
  assert.equal(sha256(Buffer.from(await download.arrayBuffer())), sha256(content));

  // Deleting the attachment is another bump and clears the metadata array.
  const deletedAttachment = await jsonRequest(
    harness.root,
    `/scenarios/account-review/attachments/${uploadBody.attachment.attachmentId}`,
    { method: 'DELETE', token },
  );
  assert.equal(deletedAttachment.status, 200);
  const afterAttachmentDelete = (await deletedAttachment.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(afterAttachmentDelete.version, '1.0.4');
  assert.equal(afterAttachmentDelete.revision, 5);
  assert.deepEqual(afterAttachmentDelete.presetAttachments, []);
  assert.equal((await fetch(`${harness.root}${uploadBody.attachment.downloadUrl}`)).status, 404);

  // Soft delete: the scenario leaves the installable list and its id becomes a tombstone.
  const deleted = await jsonRequest(harness.root, '/scenarios/account-review', { method: 'DELETE', token });
  assert.equal(deleted.status, 200);
  const deletedBody = await deleted.json() as Readonly<{ deleted: boolean; revision: number; deletedScenarioIds: readonly string[] }>;
  assert.equal(deletedBody.deleted, true);
  assert.equal(deletedBody.revision, 6);
  assert.deepEqual(deletedBody.deletedScenarioIds, ['account-review']);

  const afterDelete = await jsonRequest(harness.root, '/scenarios?includeDeleted=true', { token });
  const afterDeleteBody = await afterDelete.json() as Readonly<{
    scenarios: readonly DshScenarioBody[];
    deletedScenarioIds: readonly string[];
  }>;
  assert.deepEqual(afterDeleteBody.scenarios, []);
  assert.deepEqual(afterDeleteBody.deletedScenarioIds, ['account-review']);

  const withoutDeleted = await jsonRequest(harness.root, '/scenarios?includeDeleted=false', { token });
  assert.deepEqual((await withoutDeleted.json() as Readonly<{ deletedScenarioIds: readonly string[] }>).deletedScenarioIds, []);
});

test('DSH-01 identity carriers: header, query and body all resolve the same platform user', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());

  const header = await fetch(`${harness.root}/api/dsh/scenarios/permission`, {
    headers: { 'X-Buntu-Token': 'buntu-manager' },
  });
  assert.equal((await header.json() as Readonly<{ platformUserId: string }>).platformUserId, 'platform-manager');

  const query = await fetch(`${harness.root}/api/dsh/scenarios/permission?buntuToken=buntu-manager`);
  assert.equal((await query.json() as Readonly<{ platformUserId: string }>).platformUserId, 'platform-manager');

  const viaBody = await fetch(`${harness.root}/api/dsh/scenarios`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      buntuToken: 'buntu-manager',
      scenarioId: 'body-token',
      title: 'Body 令牌场景',
      description: '通过请求体携带 Buntu Token 创建。',
      scenarioPayload: {},
    }),
  });
  assert.equal(viaBody.status, 201);

  // Priority 3: a platform header without the shared client token is not an identity.
  const spoofed = await fetch(`${harness.root}/api/dsh/scenarios/permission`, {
    headers: { 'X-SFOA-Platform-User': 'platform-manager' },
  });
  assert.equal((await spoofed.json() as Readonly<{ authenticated: boolean }>).authenticated, false);
  const spoofedWrite = await fetch(`${harness.root}/api/dsh/scenarios`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SFOA-Platform-User': 'platform-manager' },
    body: JSON.stringify({ scenarioId: 'spoofed', title: 'x', description: 'y', scenarioPayload: {} }),
  });
  assert.equal(spoofedWrite.status, 403);

  // With the shared client token the same header is accepted (internal_bearer deployments), and
  // the service token itself is never forwarded to the Buntu identity service.
  const trusted = await fetch(`${harness.root}/api/dsh/scenarios/permission`, {
    headers: {
      Authorization: 'Bearer mcp-client-token-for-tests',
      'X-SFOA-Platform-User': 'platform-manager',
    },
  });
  assert.equal(harness.validator.calls.includes('mcp-client-token-for-tests'), false);
  assert.deepEqual(await trusted.json(), {
    authenticated: true,
    platformUserId: 'platform-manager',
    crmUsername: 'manager@example.invalid',
    canManageStandardScenario: true,
    businessUnitApi: null,
    businessUnitLabel: null,
  });
});

test('DSH-01 Admin Console path: session identity, module gate, CSRF and archived visibility', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());

  const login = await fetch(`${harness.root}/admin/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username: ADMIN, password: PASSWORD }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie);
  const { csrfToken } = await login.json() as Readonly<{ csrfToken: string }>;

  const permission = await fetch(`${harness.root}/admin/api/dsh/scenarios/permission`, { headers: { Cookie: cookie } });
  assert.deepEqual(await permission.json(), {
    authenticated: true,
    platformUserId: null,
    crmUsername: null,
    canManageStandardScenario: true,
    businessUnitApi: null,
    businessUnitLabel: null,
  });

  // The Console reaches the same catalogue through `/admin/api/dsh`, so the ADR-0034 module gate
  // and the standard Admin mutation guards apply without a second authorization implementation.
  // The Console write path needs the same Origin + CSRF proof as every other Admin mutation.
  const withoutCsrf = await fetch(`${harness.root}/admin/api/dsh/scenarios`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie },
    body: JSON.stringify({ scenarioId: 'console-made', title: '后台场景', description: '由后台创建。', scenarioPayload: {} }),
  });
  assert.equal(withoutCsrf.status, 403);
  const created = await fetch(`${harness.root}/admin/api/dsh/scenarios`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      Cookie: cookie,
      'X-SFoA-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ scenarioId: 'console-made', title: '后台场景', description: '由后台创建。', scenarioPayload: {} }),
  });
  assert.equal(created.status, 201);
  const consoleScenario = (await created.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  // No platform user exists behind a Console account, so the row records the reserved marker.
  assert.equal(consoleScenario.createdByPlatformUid, `admin:${ADMIN}`);

  // Archive it, then confirm the plugin view hides it while the Console view keeps it.
  const archived = await fetch(`${harness.root}/admin/api/dsh/scenarios/console-made`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie, 'X-SFoA-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ status: 'ARCHIVED' }),
  });
  assert.equal(archived.status, 200);
  assert.equal(((await archived.json()) as Readonly<{ scenario: DshScenarioBody }>).scenario.status, 'ARCHIVED');

  // The plugin prefix is anonymous here: no cookie, so it sees only PUBLISHED scenarios.
  const pluginView = await fetch(`${harness.root}/api/dsh/scenarios`);
  assert.deepEqual((await pluginView.json() as Readonly<{ scenarios: readonly unknown[] }>).scenarios, []);
  const consoleView = await fetch(`${harness.root}/admin/api/dsh/scenarios?includeArchived=true`, { headers: { Cookie: cookie } });
  assert.equal((await consoleView.json() as Readonly<{ scenarios: readonly unknown[] }>).scenarios.length, 1);
  // An anonymous caller asking for archived scenarios does not get them.
  const anonymousArchived = await fetch(`${harness.root}/api/dsh/scenarios?includeArchived=true`);
  assert.deepEqual((await anonymousArchived.json() as Readonly<{ scenarios: readonly unknown[] }>).scenarios, []);

  // A scoped account without the standard-scenario module is refused, even with a valid session.
  const scopedLogin = await fetch(`${harness.root}/admin/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username: SCOPED, password: SCOPED_PASSWORD }),
  });
  assert.equal(scopedLogin.status, 200);
  const scopedCookie = scopedLogin.headers.get('set-cookie');
  assert.ok(scopedCookie);
  // The Console alias is gated by ADR-0034 before the DSH router runs, so an account without the
  // module is refused with the Admin code rather than a DSH permission answer.
  const scopedPermission = await fetch(`${harness.root}/admin/api/dsh/scenarios/permission`, { headers: { Cookie: scopedCookie } });
  assert.equal(scopedPermission.status, 403);
  assert.equal(
    (await scopedPermission.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code,
    'MCP_ADMIN_FORBIDDEN',
  );
  // The same account on the plugin prefix has no session-based authority either: it is simply an
  // anonymous plugin caller and sees the published catalogue only.
  const scopedPluginView = await fetch(`${harness.root}/api/dsh/scenarios`, { headers: { Cookie: scopedCookie } });
  assert.equal(
    (await scopedPluginView.json() as Readonly<{ auth: Readonly<{ canManageStandardScenario: boolean }> }>)
      .auth.canManageStandardScenario,
    false,
  );
  const scopedWrite = await fetch(`${harness.root}/admin/api/dsh/scenarios/console-made`, {
    method: 'DELETE',
    headers: { Origin: ORIGIN, Cookie: scopedCookie },
  });
  assert.equal(scopedWrite.status, 403);
});

test('DSH-01 transport: CORS preflight, multipart upload and strict media types', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());
  const token = 'buntu-manager';

  const preflight = await fetch(`${harness.root}/api/dsh/scenarios`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://dsh.example.com', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://dsh.example.com');
  assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /X-Buntu-Token/u);

  await jsonRequest(harness.root, '/scenarios', {
    method: 'POST', token,
    body: { scenarioId: 'multipart-target', title: '附件场景', description: '用于 multipart 测试。', scenarioPayload: {} },
  });

  const form = new FormData();
  form.append('file', new Blob([Buffer.from('mock-bytes')], { type: 'application/octet-stream' }), '样例.bin');
  const multipart = await fetch(`${harness.root}/api/dsh/scenarios/multipart-target/attachments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  assert.equal(multipart.status, 201);
  const uploaded = await multipart.json() as Readonly<{
    attachment: Readonly<{ fileName: string; fileSize: number; mimeType: string }>;
    scenario: DshScenarioBody;
  }>;
  assert.equal(uploaded.attachment.fileName, '样例.bin');
  assert.equal(uploaded.attachment.fileSize, 10);
  assert.equal(uploaded.attachment.mimeType, 'application/octet-stream');
  assert.equal(uploaded.scenario.version, '1.0.1');

  const wrongType = await fetch(`${harness.root}/api/dsh/scenarios/multipart-target`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
    body: 'description=nope',
  });
  assert.equal(wrongType.status, 415);

  const badId = await fetch(`${harness.root}/api/dsh/scenarios/not%24valid`, { method: 'PUT', headers: authHeaders(token) });
  assert.equal(badId.status, 400);

  const wrongMethod = await fetch(`${harness.root}/api/dsh/scenarios`, { method: 'DELETE', headers: authHeaders(token) });
  assert.equal(wrongMethod.status, 405);
  assert.equal(((await wrongMethod.json()) as Readonly<{ error: Readonly<{ code: string }> }>).error.code, 'DSH_SCENARIO_METHOD_NOT_ALLOWED');
});

test('DSH-01.1 business system is a first-class field: round-tripped, defaulted, filtered and validated', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());
  const token = 'buntu-manager';

  const create = (body: Readonly<Record<string, unknown>>) => jsonRequest(harness.root, '/scenarios', {
    method: 'POST', token, body,
  });
  const businessSystemOf = (scenario: DshScenarioBody): unknown => scenario.businessSystem;
  const payloadBusinessSystemOf = (scenario: DshScenarioBody): unknown =>
    (scenario.scenarioPayload as Readonly<{ businessSystem?: unknown }>).businessSystem;

  // A 1.7.0 plugin sends no field at all: the server stores the documented default in both places.
  const noHint = await create({
    scenarioId: 'no-hint', title: '无提示场景', description: '老插件创建的场景。', scenarioPayload: { pinnedSkills: [] },
  });
  assert.equal(noHint.status, 201);
  const noHintScenario = (await noHint.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(businessSystemOf(noHintScenario), 'CRM');
  assert.equal(payloadBusinessSystemOf(noHintScenario), 'CRM');
  assert.equal(noHintScenario.version, '1.0.0', 'adding the field did not fabricate a version');
  assert.equal(noHintScenario.revision, 1);

  // A 1.8.0 plugin only carries it in the payload passthrough — including keys the server has
  // never heard of, which must survive untouched.
  const payloadHint = await create({
    scenarioId: 'tapd-hint',
    title: 'TAPD 场景',
    description: '业务系统只出现在 payload 中。',
    scenarioPayload: { pinnedSkills: [], businessSystem: 'TAPD', futurePluginKey: { nested: [1, 2] } },
  });
  assert.equal(payloadHint.status, 201);
  const payloadHintScenario = (await payloadHint.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(businessSystemOf(payloadHintScenario), 'TAPD');
  assert.equal(payloadBusinessSystemOf(payloadHintScenario), 'TAPD');
  assert.deepEqual(
    (payloadHintScenario.scenarioPayload as Readonly<{ futurePluginKey: unknown }>).futurePluginKey,
    { nested: [1, 2] },
  );

  // The top-level field wins, and both copies are written back as the same value.
  const topLevel = await create({
    scenarioId: 'custom-system',
    title: '自研结算场景',
    description: '顶层字段优先于 payload。',
    businessSystem: '自研结算',
    scenarioPayload: { pinnedSkills: [], businessSystem: 'TAPD' },
  });
  assert.equal(topLevel.status, 201);
  const topLevelScenario = (await topLevel.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(businessSystemOf(topLevelScenario), '自研结算');
  assert.equal(payloadBusinessSystemOf(topLevelScenario), '自研结算');

  // Values the plugin itself would refuse are a 400 on the same stable code, for both writes.
  for (const invalid of ['x'.repeat(35), 'CRM/TAPD', '   ']) {
    const rejected = await create({
      scenarioId: `invalid-${invalid.length}`, title: '非法业务系统', description: '应被拒绝。',
      businessSystem: invalid, scenarioPayload: { pinnedSkills: [] },
    });
    assert.equal(rejected.status, 400, `${JSON.stringify(invalid)} must be rejected on create`);
    const rejectedBody = await rejected.json() as Readonly<{ error: Readonly<{ code: string; issues: readonly unknown[] }> }>;
    assert.equal(rejectedBody.error.code, 'DSH_SCENARIO_INPUT_INVALID');
    assert.ok(rejectedBody.error.issues.length > 0);

    const rejectedUpdate = await jsonRequest(harness.root, '/scenarios/tapd-hint', {
      method: 'PUT', token, body: { businessSystem: invalid },
    });
    assert.equal(rejectedUpdate.status, 400, `${JSON.stringify(invalid)} must be rejected on update`);
    assert.equal(
      (await rejectedUpdate.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code,
      'DSH_SCENARIO_INPUT_INVALID',
    );
  }
  assert.equal((await harness.store.repositories.dshScenarios.getById('tapd-hint'))?.businessSystem, 'TAPD',
    'a rejected write changes nothing');

  // Filtering: exact and case-insensitive, without touching the tombstones or other workspaces.
  const listOf = async (query: string): Promise<readonly string[]> => {
    const response = await jsonRequest(harness.root, `/scenarios${query}`, { token });
    assert.equal(response.status, 200, query);
    return (await response.json() as Readonly<{ scenarios: readonly DshScenarioBody[] }>)
      .scenarios.map((scenario) => scenario.scenarioId).sort();
  };
  assert.deepEqual(await listOf(''), ['custom-system', 'no-hint', 'tapd-hint']);
  assert.deepEqual(await listOf('?businessSystem=crm'), ['no-hint'], 'lowercase matches CRM');
  assert.deepEqual(await listOf('?businessSystem=TAPD'), ['tapd-hint']);
  assert.deepEqual(await listOf('?businessSystem=%E8%87%AA%E7%A0%94%E7%BB%93%E7%AE%97'), ['custom-system']);
  assert.deepEqual(await listOf('?businessSystem=Salesforce'), []);
  assert.deepEqual(await listOf('?businessSystem='), ['custom-system', 'no-hint', 'tapd-hint'], 'a cleared filter is no filter');
  assert.deepEqual(await listOf('?businessSystem=TAPD&includeDeleted=false'), ['tapd-hint']);

  const badFilter = await jsonRequest(harness.root, '/scenarios?businessSystem=CRM%2FTAPD', { token });
  assert.equal(badFilter.status, 400);
  assert.equal(
    (await badFilter.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code,
    'DSH_SCENARIO_INPUT_INVALID',
  );

  // Moving a scenario to another workspace is an ordinary edit: version and revision step by one.
  const moved = await jsonRequest(harness.root, '/scenarios/tapd-hint', {
    method: 'PUT', token, body: { businessSystem: 'CRM' },
  });
  assert.equal(moved.status, 200);
  const movedScenario = (await moved.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(businessSystemOf(movedScenario), 'CRM');
  assert.equal(payloadBusinessSystemOf(movedScenario), 'CRM');
  assert.equal(movedScenario.version, '1.0.1');
  assert.equal(movedScenario.revision, 2);
  assert.deepEqual(await listOf('?businessSystem=TAPD'), []);
  assert.deepEqual(await listOf('?businessSystem=crm'), ['no-hint', 'tapd-hint']);

  // An edit that names no business system keeps the row where it is.
  const titleOnly = await jsonRequest(harness.root, '/scenarios/custom-system', {
    method: 'PUT', token, body: { title: '自研结算场景（标准版）' },
  });
  const titleOnlyScenario = (await titleOnly.json() as Readonly<{ scenario: DshScenarioBody }>).scenario;
  assert.equal(businessSystemOf(titleOnlyScenario), '自研结算');
  assert.equal(payloadBusinessSystemOf(titleOnlyScenario), '自研结算');
});

type DshScenarioBody = Readonly<{
  scenarioId: string;
  title: string;
  category: string;
  businessSystem: string;
  description: string;
  version: string;
  revision: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  createdByPlatformUid: string;
  createdByCrmUser: string | null;
  scenarioPayload: unknown;
  presetAttachments: readonly Readonly<{
    attachmentId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    sha256: string;
    downloadUrl: string;
  }>[];
}>;

type DshScopeScenarioBody = DshScenarioBody & Readonly<{
  scopeMode: string;
  businessUnitApis: readonly string[];
  allowedPlatformUserIds: readonly string[];
}>;

/**
 * DSH-02 acceptance: who sees which standard scenario.
 *
 * The matrix is deliberately small but complete — one `ALL` scenario, one business-unit scenario,
 * one allow-list scenario, and five caller shapes: business unit A, business unit B, a platform
 * user with a profile and *no* identity route, a profile with no business unit, and a caller with
 * no credential. The last two exist to prove that "no business unit" means "always-visible
 * scenarios only" and never "every business unit".
 */
test('DSH-02 visibility scope: business units, allow-list, non-CRM users and attachment parity', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());

  const units = harness.store.repositories.businessUnits;
  await units.create({ businessUnitApi: 'BU_A', label: '事业体A', enabled: true, remark: null });
  await units.create({ businessUnitApi: 'BU_B', label: '事业体B', enabled: true, remark: null });

  const users = harness.store.repositories.platformUsers;
  const profile = async (platformUserId: string, businessUnitApi: string | null) => users.create({
    platformUserId,
    userName: `${platformUserId} 姓名`,
    businessUnitApi,
    enabled: true,
    source: 'MANUAL',
    remark: null,
  });
  await profile('platform-a', 'BU_A');
  await profile('platform-b', 'BU_B');
  // Registered and classified, but deliberately without an identity route: a non-CRM user.
  await profile('platform-c', 'BU_A');
  // Registered but not yet classified.
  await profile('platform-void', null);
  const dormant = await profile('platform-dormant', 'BU_A');
  await users.update('platform-dormant', {
    userName: dormant.userName, businessUnitApi: 'BU_A', enabled: false, remark: null, rowVersion: dormant.rowVersion,
  });

  await createRoute(harness.store, 'platform-a', 'a@example.invalid');
  await createRoute(harness.store, 'platform-b', 'b@example.invalid');

  const manager = 'buntu-manager';
  const createScenario = async (body: unknown): Promise<void> => {
    const response = await jsonRequest(harness.root, '/scenarios', { method: 'POST', token: manager, body });
    assert.equal(response.status, 201, `create ${JSON.stringify(body)}`);
  };
  await createScenario({ scenarioId: 'all-scene', title: '全员场景', description: '所有调用者可见', scenarioPayload: {} });
  await createScenario({
    scenarioId: 'bu-a-scene', title: 'A 事业体场景', description: '仅 A 事业体可见',
    scenarioPayload: {}, scope: { scopeMode: 'RESTRICTED', businessUnitApis: ['BU_A'] },
  });
  await createScenario({
    scenarioId: 'allow-scene', title: '白名单场景', description: '仅指定用户可见',
    scenarioPayload: {}, scope: { scopeMode: 'RESTRICTED', allowedPlatformUserIds: ['platform-b'] },
  });

  const catalogue = async (token?: string) => {
    const response = await jsonRequest(harness.root, '/scenarios', token ? { token } : {});
    assert.equal(response.status, 200);
    return response.json() as Promise<Readonly<{
      auth: Readonly<{ authenticated: boolean; businessUnitApi: string | null; businessUnitLabel: string | null }>;
      scenarios: readonly DshScopeScenarioBody[];
    }>>;
  };
  const ids = async (token?: string) => (await catalogue(token)).scenarios.map((s) => s.scenarioId).sort();

  assert.deepEqual(await ids('buntu-a'), ['all-scene', 'bu-a-scene']);
  assert.deepEqual(await ids('buntu-b'), ['all-scene', 'allow-scene']);

  // A profile authenticates the caller and supplies the business unit, with no route in sight.
  const nonCrm = await catalogue('buntu-c');
  assert.equal(nonCrm.auth.authenticated, true);
  assert.equal(nonCrm.auth.businessUnitApi, 'BU_A');
  assert.equal(nonCrm.auth.businessUnitLabel, '事业体A');
  assert.deepEqual(nonCrm.scenarios.map((s) => s.scenarioId).sort(), ['all-scene', 'bu-a-scene']);

  // Authenticating is not authorizing: publishing still needs the route capability.
  const nonCrmWrite = await jsonRequest(harness.root, '/scenarios', {
    method: 'POST', token: 'buntu-c',
    body: { scenarioId: 'non-crm', title: '越权发布', description: '应当被拒绝', scenarioPayload: {} },
  });
  assert.equal(nonCrmWrite.status, 403);

  // No business unit, an anonymous caller and a disabled profile all see the same single scenario.
  for (const token of ['buntu-void', undefined, 'buntu-dormant'] as const) {
    assert.deepEqual(await ids(token), ['all-scene'], `caller ${token ?? '<anonymous>'}`);
  }
  assert.equal((await catalogue('buntu-dormant')).auth.authenticated, false);

  // The allow-list names colleagues, so only a manager receives it.
  const managerView = await catalogue(manager);
  assert.deepEqual(
    managerView.scenarios.find((s) => s.scenarioId === 'allow-scene')?.allowedPlatformUserIds,
    ['platform-b'],
  );
  const bView = await catalogue('buntu-b');
  assert.deepEqual(bView.scenarios.find((s) => s.scenarioId === 'allow-scene')?.allowedPlatformUserIds, []);

  // Attachment bytes obey the same rule as the list entry: knowing the id is not access.
  const upload = await jsonRequest(harness.root, '/scenarios/bu-a-scene/attachments', {
    method: 'POST', token: manager,
    body: { fileName: 'scope.txt', mimeType: 'text/plain', contentBase64: Buffer.from('scope').toString('base64') },
  });
  assert.equal(upload.status, 201);
  const attachmentId = (await upload.json() as Readonly<{ attachment: Readonly<{ attachmentId: string }> }>)
    .attachment.attachmentId;
  const download = (token: string) => fetch(
    `${harness.root}/api/dsh/scenarios/bu-a-scene/attachments/${attachmentId}`,
    { headers: authHeaders(token) },
  );
  assert.equal((await download('buntu-a')).status, 200);
  assert.equal((await download('buntu-b')).status, 404);
  assert.equal((await download('buntu-c')).status, 200);

  // A 1.16.1-style edit carries no scope field at all; the stored restriction must survive it.
  const legacyEdit = await jsonRequest(harness.root, '/scenarios/bu-a-scene', {
    method: 'PUT', token: manager, body: { title: 'A 事业体场景（运营改名）' },
  });
  assert.equal(legacyEdit.status, 200);
  const edited = (await legacyEdit.json() as Readonly<{ scenario: DshScopeScenarioBody }>).scenario;
  assert.equal(edited.scopeMode, 'RESTRICTED');
  assert.deepEqual(edited.businessUnitApis, ['BU_A']);
  assert.deepEqual(await ids('buntu-b'), ['all-scene', 'allow-scene']);

  // A RESTRICTED scenario granting nothing would be unreachable, so it is refused at the contract.
  const unreachable = await jsonRequest(harness.root, '/scenarios', {
    method: 'POST', token: manager,
    body: {
      scenarioId: 'unreachable', title: '无授权受限场景', description: 'x', scenarioPayload: {},
      scope: { scopeMode: 'RESTRICTED' },
    },
  });
  assert.equal(unreachable.status, 400);

  // A grant naming a business unit that does not exist can never match anyone; it is refused too.
  const unknownUnit = await jsonRequest(harness.root, '/scenarios', {
    method: 'POST', token: manager,
    body: {
      scenarioId: 'unknown-unit', title: '未知事业体场景', description: 'x', scenarioPayload: {},
      scope: { scopeMode: 'RESTRICTED', businessUnitApis: ['BU_UNKNOWN'] },
    },
  });
  assert.equal(unknownUnit.status, 400);
});

/**
 * The business-unit vocabulary the plugin reads instead of shipping its own list.
 *
 * Disabled units are omitted (they must not be offered for a new grant) and an unauthenticated
 * caller receives an empty list with `authenticated: false` rather than an error, so a plugin
 * screen that is otherwise rendering fine does not break.
 */
test('DSH-02 business units: authenticated vocabulary, anonymous empty list, disabled excluded', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());
  // The token map is shared with the scope test, so this caller needs a route of its own here.
  await createRoute(harness.store, 'platform-a', 'a@example.invalid');
  const units = harness.store.repositories.businessUnits;
  await units.create({ businessUnitApi: 'BU_A', label: '事业体A', enabled: true, remark: null });
  const retired = await units.create({ businessUnitApi: 'BU_OLD', label: '已停用事业体', enabled: true, remark: null });
  await units.update('BU_OLD', {
    label: retired.label, enabled: false, remark: null, rowVersion: retired.rowVersion,
  });

  const read = async (token?: string) => {
    const response = await jsonRequest(harness.root, '/business-units', token ? { token } : {});
    assert.equal(response.status, 200);
    return response.json() as Promise<Readonly<{
      auth: Readonly<{ authenticated: boolean }>;
      businessUnits: readonly Readonly<{ api: string; label: string }>[];
    }>>;
  };

  assert.deepEqual((await read('buntu-a')).businessUnits, [{ api: 'BU_A', label: '事业体A' }]);
  const anonymous = await read();
  assert.equal(anonymous.auth.authenticated, false);
  assert.deepEqual(anonymous.businessUnits, []);
});

test('DSH-02 platform-user lookup: manager-only, keyword-filtered, disabled excluded, bounded', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());
  await harness.store.repositories.businessUnits.create({
    businessUnitApi: 'BU_A', label: '事业体A', enabled: true, remark: null,
  });
  const users = harness.store.repositories.platformUsers;
  await users.create({
    platformUserId: 'P1001', userName: '张三', businessUnitApi: 'BU_A',
    enabled: true, source: 'MANUAL', remark: null,
  });
  await users.create({
    platformUserId: 'P1002', userName: '李四', businessUnitApi: null,
    enabled: false, source: 'MANUAL', remark: null,
  });

  const read = async (query: string, token?: string) =>
    jsonRequest(harness.root, `/platform-users${query}`, token ? { token } : {});

  // The picker resolves by display name and by the exact identifier it will write into the grant.
  for (const query of ['?q=' + encodeURIComponent('张三'), '?q=P1001']) {
    const response = await read(query, 'buntu-manager');
    assert.equal(response.status, 200);
    const body = await response.json() as Readonly<{
      auth: Readonly<{ canManageStandardScenario: boolean }>;
      platformUsers: readonly Readonly<{
        platformUserId: string; userName: string; businessUnitApi: string | null; businessUnitLabel: string | null;
      }>[];
    }>;
    assert.equal(body.auth.canManageStandardScenario, true);
    assert.deepEqual(body.platformUsers, [{
      platformUserId: 'P1001', userName: '张三', businessUnitApi: 'BU_A', businessUnitLabel: '事业体A',
    }]);
  }

  // A disabled profile cannot authenticate and would never see the scenario, so it is not offered.
  assert.deepEqual(
    (await (await read('?q=P1002', 'buntu-manager')).json() as Readonly<{ platformUsers: unknown[] }>).platformUsers,
    [],
  );
  // An empty query is deliberately not a directory export.
  assert.deepEqual(
    (await (await read('?q=', 'buntu-manager')).json() as Readonly<{ platformUsers: unknown[] }>).platformUsers,
    [],
  );

  const denied = await read('?q=P1', 'buntu-normal');
  assert.equal(denied.status, 403);
  assert.equal((await denied.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code,
    'DSH_SCENARIO_PERMISSION_DENIED');
  assert.equal((await read('?q=P1')).status, 403);

  const tooLong = await read(`?q=${'x'.repeat(129)}`, 'buntu-manager');
  assert.equal(tooLong.status, 400);
  assert.equal((await tooLong.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code,
    'DSH_SCENARIO_INPUT_INVALID');
});

/**
 * DSH-02.2 self-registration.
 *
 * The endpoint exists so a plugin user the platform already authenticates can stop being told
 * "this account has no MCP profile yet". Everything that makes it safe is asserted here rather
 * than assumed: the platform user id comes from the credential and never from the body, an Admin
 * session is not a platform user, a disabled state is refused instead of repaired, and a repeat or
 * a concurrent repeat produces one row rather than a second identity.
 */
test('DSH-02.2 self-registration: credential-owned id, create-only, disabled states refused', async (context) => {
  const harness = await startHarness();
  context.after(() => harness.server.close());

  await harness.store.repositories.businessUnits.create({
    businessUnitApi: 'BU_A', label: '事业体A', enabled: true, remark: null,
  });
  const publish = async (body: unknown): Promise<void> => {
    const response = await jsonRequest(harness.root, '/scenarios', { method: 'POST', token: 'buntu-manager', body });
    assert.equal(response.status, 201, `publish ${JSON.stringify(body)}`);
  };
  // One company-wide scenario and one restricted to BU_A: an unclassified profile sees only the first.
  await publish({ scenarioId: 'all-scene', title: '全员场景', description: '所有人可见', scenarioPayload: {} });
  await publish({
    scenarioId: 'bu-scene', title: 'A 事业体场景', description: '仅 A 事业体可见', scenarioPayload: {},
    scope: { scopeMode: 'RESTRICTED', businessUnitApis: ['BU_A'] },
  });

  type RegisterBody = Readonly<{
    created: boolean;
    authenticated: boolean;
    platformUser: Readonly<{
      platformUserId: string; userName: string; businessUnitApi: string | null;
      enabled: boolean; source: string;
    }> | null;
  }>;
  const users = harness.store.repositories.platformUsers;
  const register = (token: string | undefined, body?: unknown) => jsonRequest(
    harness.root,
    '/platform-users/register',
    { method: 'POST', ...(token === undefined ? {} : { token }), ...(body === undefined ? {} : { body }) },
  );
  const errorCode = async (response: Response): Promise<string> =>
    (await response.json() as Readonly<{ error: Readonly<{ code: string }> }>).error.code;

  // 1. A first visit creates exactly the five documented fields: unclassified, enabled, self-registered.
  const first = await register('buntu-self', { userName: '张三' });
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), {
    created: true,
    authenticated: true,
    platformUser: {
      platformUserId: 'platform-self', userName: '张三', businessUnitApi: null,
      enabled: true, source: 'SELF_REGISTERED',
    },
  });

  // 2. The very next catalogue read authenticates that token, with no business unit and only ALL.
  const catalogue = await jsonRequest(harness.root, '/scenarios', { token: 'buntu-self' });
  assert.equal(catalogue.status, 200);
  const listing = await catalogue.json() as Readonly<{
    auth: Readonly<{ authenticated: boolean; platformUserId: string | null; businessUnitApi: string | null }>;
    scenarios: readonly Readonly<{ scenarioId: string }>[];
  }>;
  assert.equal(listing.auth.authenticated, true);
  assert.equal(listing.auth.platformUserId, 'platform-self');
  assert.equal(listing.auth.businessUnitApi, null);
  assert.deepEqual(listing.scenarios.map((entry) => entry.scenarioId).sort(), ['all-scene']);

  // 3. Retrying is idempotent: 200, created:false, one row, and the stored name is not overwritten.
  const repeated = await register('buntu-self', { userName: '李四' });
  assert.equal(repeated.status, 200);
  const repeatedBody = await repeated.json() as RegisterBody;
  assert.equal(repeatedBody.created, false);
  assert.equal(repeatedBody.authenticated, true);
  assert.equal(repeatedBody.platformUser?.userName, '张三');
  const roster = await users.list({ limit: 100, offset: 0 });
  assert.equal(roster.items.filter((entry) => entry.platformUserId === 'platform-self').length, 1);

  // 4. A disabled identity route with no profile is a refusal, and nothing is created.
  const routeBlocked = await register('buntu-disabled-route', {});
  assert.equal(routeBlocked.status, 409);
  assert.equal(await errorCode(routeBlocked), 'DSH_PLATFORM_USER_ROUTE_DISABLED');
  assert.equal(await users.getByPlatformUserId('platform-disabled'), undefined);

  // 5. A disabled profile is refused too — and neither re-enabled nor re-sourced nor renamed.
  await users.create({
    platformUserId: 'platform-self-dormant', userName: '原姓名', businessUnitApi: 'BU_A',
    enabled: false, source: 'MANUAL', remark: null,
  });
  const profileBlocked = await register('buntu-self-dormant', { userName: '改名' });
  assert.equal(profileBlocked.status, 409);
  assert.equal(await errorCode(profileBlocked), 'DSH_PLATFORM_USER_DISABLED');
  const dormant = await users.getByPlatformUserId('platform-self-dormant');
  assert.equal(dormant?.enabled, false);
  assert.equal(dormant?.source, 'MANUAL');
  assert.equal(dormant?.userName, '原姓名');

  // 6. No credential at all is a 401, not a 200 with `authenticated:false`: there is nobody to register.
  const anonymous = await register(undefined, {});
  assert.equal(anonymous.status, 401);
  assert.equal(await errorCode(anonymous), 'DSH_SCENARIO_TOKEN_INVALID');

  // An Admin session is an operator, not a platform user, so it cannot register anyone either —
  // including the bootstrapped full-access account.
  const login = await fetch(`${harness.root}/admin/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username: ADMIN, password: PASSWORD }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie);
  const adminRegister = await fetch(`${harness.root}/api/dsh/platform-users/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie },
    body: JSON.stringify({ userName: '后台账号' }),
  });
  assert.equal(adminRegister.status, 401);
  assert.equal(await errorCode(adminRegister), 'DSH_SCENARIO_TOKEN_INVALID');

  // 7. A body that names somebody else is stripped: the row is still the token's own identity.
  //    A blank name falls back to that identity, which is the same call.
  const spoof = await register('buntu-self-blank', { platformUserId: 'attacker', userName: '   ' });
  assert.equal(spoof.status, 201);
  const spoofBody = await spoof.json() as RegisterBody;
  assert.equal(spoofBody.platformUser?.platformUserId, 'platform-self-blank');
  assert.equal(spoofBody.platformUser?.userName, 'platform-self-blank');
  assert.equal(await users.getByPlatformUserId('attacker'), undefined);

  // 8. A name of the wrong type or over the column bound is a contract error, not a truncation.
  for (const userName of [123, 'x'.repeat(129)]) {
    const invalid = await register('buntu-self-race', { userName });
    assert.equal(invalid.status, 400, `userName ${String(userName).length}`);
    assert.equal(await errorCode(invalid), 'DSH_SCENARIO_INPUT_INVALID');
  }
  assert.equal(await users.getByPlatformUserId('platform-self-race'), undefined);

  // 9. Two concurrent first visits: one create wins, the other re-reads it, and one row exists.
  const [left, right] = await Promise.all([
    register('buntu-self-race', { userName: '并发甲' }),
    register('buntu-self-race', { userName: '并发乙' }),
  ]);
  assert.deepEqual([left.status, right.status].sort((a, b) => a - b), [200, 201]);
  const raced = (await users.list({ limit: 100, offset: 0 })).items
    .filter((entry) => entry.platformUserId === 'platform-self-race');
  assert.equal(raced.length, 1);
  assert.ok(raced[0]?.userName === '并发甲' || raced[0]?.userName === '并发乙');
});

function sha256(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

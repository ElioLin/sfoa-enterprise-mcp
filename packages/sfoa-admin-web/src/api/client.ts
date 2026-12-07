import type {
  AdminAuditsResponse,
  AdminAuditQuery,
  AdminAuditTraceDto,
  AdminBusinessUnitsResponse,
  AdminPlatformUsersResponse,
  AdminDiagnosticConfigUpdateInput,
  AdminDmlPoliciesResponse,
  AdminDmlPolicyCreateInput,
  AdminDmlPolicyUpdateInput,
  AdminManagedDmlFieldRuleCreateInput,
  AdminManagedDmlFieldRuleUpdateInput,
  AdminManagedDmlFieldRulesResponse,
  AdminIdentityRouteCreateInput,
  AdminIdentityRouteUpdateInput,
  AdminIdentityCredentialResponse,
  AdminIdentityRouteBatchCreateResponse,
  AdminIdentityRouteBatchVerifyResponse,
  AdminIdentityRouteDto,
  AdminRoutesResponse,
  AdminSessionDto,
  AdminToolControlUpdateInput,
  AdminToolsResponse,
  AuditRecord,
  AuditPayloadEvidenceRecord,
  BusinessUnitRecord,
  DashboardDto,
  DiagnosticConfigRecord,
  DshAttachmentMutationResponse,
  DshDeletedScenarioResponse,
  DshScenarioListResponse,
  DshScenarioResponse,
  DshScenarioScopeMode,
  DiagnosticPageDto,
  DiagnosticVerificationDto,
  DmlPolicyRecord,
  ManagedDmlFieldRuleRecord,
  PlatformUserRecord,
  PlatformUserSource,
  RouteVerificationDto,
  RuntimeSettingKey,
  RuntimeSettingRecord,
  UiSnapshotSummary,
  SystemStatusDto,
  ToolControlRecord,
} from '@sfoa/control-plane';

const API_BASE = '/admin/api';
export const UNAUTHORIZED_EVENT = 'sfoa:admin-unauthorized';
let csrfToken: string | undefined;

export class ApiError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly correlationId?: string,
    public readonly issues: readonly Readonly<{ path: string; message: string }>[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type AuditFilters = AdminAuditQuery;

/** The Console's view of the DSH write contract; the server re-validates every field. */
export type DshScenarioWriteBody = Readonly<{
  scenarioId: string;
  title: string;
  category?: string;
  description: string;
  /** DSH-01.1. Required in the Console form, optional on the wire (older plugins omit it). */
  businessSystem?: string;
  /** DSH-02. Omitted on create means `ALL` (visible to everyone, the pre-DSH-02 behaviour). */
  scope?: DshScenarioScopeBody;
  scenarioPayload: unknown;
  status?: 'PUBLISHED' | 'ARCHIVED';
}>;

export type DshScenarioPatchBody = Readonly<{
  title?: string;
  category?: string;
  description?: string;
  businessSystem?: string;
  /** Omitted keeps the stored scope; `ALL` widens and clears both grant lists. */
  scope?: DshScenarioScopeBody;
  scenarioPayload?: unknown;
  status?: 'PUBLISHED' | 'ARCHIVED';
}>;

/** `RESTRICTED` with both lists empty is rejected by the server: it would hide the scenario from everyone. */
export type DshScenarioScopeBody = Readonly<{
  scopeMode: DshScenarioScopeMode;
  businessUnitApis?: readonly string[];
  allowedPlatformUserIds?: readonly string[];
}>;

export type BusinessUnitWriteBody = Readonly<{
  /** Create only: immutable afterwards because stored grants compare against it. */
  businessUnitApi?: string;
  label: string;
  enabled: boolean;
  remark?: string | null;
}>;

export type PlatformUserWriteBody = Readonly<{
  platformUserId?: string;
  userName: string;
  businessUnitApi: string | null;
  enabled: boolean;
  remark?: string | null;
}>;

export type PlatformUserQuery = Readonly<{
  keyword?: string;
  businessUnitApi?: string;
  /** Only profiles with no business unit yet — the queue self-registration fills. */
  unclassified?: boolean;
  includeDisabled?: boolean;
  limit?: number;
  offset?: number;
}>;

export type PlatformUserImportResult = Readonly<{
  created: number;
  updated: number;
  skipped: number;
  errors: readonly Readonly<{ line: number; message: string }>[];
}>;

export type DshAttachmentBody = Readonly<{
  fileName: string;
  mimeType: string;
  contentBase64: string;
}>;

export const adminApi = Object.freeze({
  uiSnapshots: () => request<readonly UiSnapshotSummary[]>('/ui-context/snapshots'),
  refreshUiSnapshot: (objectApiName: string) => request<{ status: string }>(`/ui-context/${encodeURIComponent(objectApiName)}/refresh`, { method: 'POST', body: {} }),
  login: async (input: Readonly<{ username: string; password: string }>): Promise<AdminSessionDto> => {
    const session = await request<AdminSessionDto>('/auth/login', { method: 'POST', body: input, skipCsrf: true });
    csrfToken = session.csrfToken;
    return session;
  },
  logout: async (): Promise<void> => {
    await request('/auth/logout', { method: 'POST' });
    csrfToken = undefined;
  },
  me: async (): Promise<AdminSessionDto> => {
    const session = await request<AdminSessionDto>('/auth/me');
    csrfToken = session.csrfToken;
    return session;
  },
  dashboard: () => request<DashboardDto>('/dashboard'),
  routes: (limit: number, offset: number, keyword?: string) => {
    const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (keyword) query.set('keyword', keyword);
    return request<AdminRoutesResponse>(`/routes?${query}`);
  },
  createRoute: (input: AdminIdentityRouteCreateInput) => request<AdminIdentityCredentialResponse>('/routes', { method: 'POST', body: input }),
  updateRoute: (id: string, input: AdminIdentityRouteUpdateInput) => request<AdminIdentityRouteDto>(`/routes/${encodeURIComponent(id)}`, { method: 'PUT', body: input }),
  disableRoute: (id: string, rowVersion: string) => request<AdminIdentityRouteDto>(
    `/routes/${encodeURIComponent(id)}/disable`,
    { method: 'POST', body: { rowVersion } },
  ),
  deleteRoute: (id: string, rowVersion: string) => request<Readonly<{ status: 'DELETED'; routeId: string }>>(
    `/routes/${encodeURIComponent(id)}`,
    { method: 'DELETE', body: { rowVersion } },
  ),
  routeCredential: (id: string) => request<AdminIdentityCredentialResponse>(`/routes/${encodeURIComponent(id)}/credential`),
  regenerateRouteCredential: (
    id: string,
    input: Readonly<{ credentialId: string | null; credentialRowVersion: string | null; routeRowVersion: string }>,
  ) => request<AdminIdentityCredentialResponse>(`/routes/${encodeURIComponent(id)}/credential/regenerate`, { method: 'POST', body: input }),
  verifyRoute: (id: string) => request<RouteVerificationDto>(`/routes/${encodeURIComponent(id)}/verify`, { method: 'POST' }),
  batchCreateRoutes: (routes: readonly AdminIdentityRouteCreateInput[]) => request<AdminIdentityRouteBatchCreateResponse>(
    '/routes/batch',
    { method: 'POST', body: { routes } },
  ),
  batchVerifyRoutes: (ids: readonly string[]) => request<AdminIdentityRouteBatchVerifyResponse>(
    '/routes/batch-verify',
    { method: 'POST', body: { ids } },
  ),
  /**
   * DSH-02 business units.
   *
   * The list is unpaginated on purpose: it is a vocabulary a form selects from, so a unit behind a
   * "next page" would be unreachable from the scope editor. `includeDisabled` is explicit because
   * a disabled unit must still be shown on the page that re-enables it, but must not be offered as
   * a new grant.
   */
  businessUnits: (includeDisabled = true) => request<AdminBusinessUnitsResponse>(
    `/business-units?includeDisabled=${includeDisabled ? 'true' : 'false'}`,
  ),
  createBusinessUnit: (input: BusinessUnitWriteBody) => request<BusinessUnitRecord>(
    '/business-units',
    { method: 'POST', body: input },
  ),
  updateBusinessUnit: (businessUnitApi: string, input: BusinessUnitWriteBody & Readonly<{ rowVersion: string }>) =>
    request<BusinessUnitRecord>(`/business-units/${encodeURIComponent(businessUnitApi)}`, { method: 'PUT', body: input }),
  deleteBusinessUnit: (businessUnitApi: string, rowVersion: string) =>
    request<Readonly<{ status: 'DELETED'; businessUnitApi: string }>>(
      `/business-units/${encodeURIComponent(businessUnitApi)}`,
      { method: 'DELETE', body: { rowVersion } },
    ),
  /** DSH-02 platform users: everyone who may use the platform, with or without a CRM account. */
  platformUsers: (query: PlatformUserQuery = {}) => {
    const search = new URLSearchParams({
      limit: String(query.limit ?? 25),
      offset: String(query.offset ?? 0),
      includeDisabled: query.includeDisabled ? 'true' : 'false',
    });
    if (query.keyword) search.set('keyword', query.keyword);
    if (query.businessUnitApi) search.set('businessUnitApi', query.businessUnitApi);
    if (query.unclassified) search.set('unclassified', 'true');
    return request<AdminPlatformUsersResponse>(`/platform-users?${search.toString()}`);
  },
  createPlatformUser: (input: PlatformUserWriteBody & Readonly<{ source?: PlatformUserSource }>) =>
    request<PlatformUserRecord>('/platform-users', { method: 'POST', body: input }),
  updatePlatformUser: (platformUserId: string, input: PlatformUserWriteBody & Readonly<{ rowVersion: string }>) =>
    request<PlatformUserRecord>(`/platform-users/${encodeURIComponent(platformUserId)}`, { method: 'PUT', body: input }),
  deletePlatformUser: (platformUserId: string, rowVersion: string) =>
    request<Readonly<{ status: 'DELETED'; platformUserId: string }>>(
      `/platform-users/${encodeURIComponent(platformUserId)}`,
      { method: 'DELETE', body: { rowVersion } },
    ),
  /** Bulk registration from a pasted spreadsheet block: `platformUserId,userName,businessUnitApi`. */
  importPlatformUsers: (csv: string) => request<PlatformUserImportResult>(
    '/platform-users/import',
    { method: 'POST', body: { csv } },
  ),
  tools: () => request<AdminToolsResponse>('/tools'),
  updateTool: (toolName: string, input: AdminToolControlUpdateInput) => request<ToolControlRecord>(
    `/tools/${encodeURIComponent(toolName)}`,
    { method: 'PUT', body: input },
  ),
  dmlPolicies: (limit: number, offset: number) => request<AdminDmlPoliciesResponse>(`/dml-policies?limit=${limit}&offset=${offset}`),
  allDmlPolicies: () => loadAllDmlPolicies(),
  createDmlPolicy: (input: AdminDmlPolicyCreateInput) => request<DmlPolicyRecord>('/dml-policies', { method: 'POST', body: input }),
  updateDmlPolicy: (id: string, input: AdminDmlPolicyUpdateInput) => request<DmlPolicyRecord>(
    `/dml-policies/${encodeURIComponent(id)}`,
    { method: 'PUT', body: input },
  ),
  disableDmlPolicy: (id: string, rowVersion: string) => request<DmlPolicyRecord>(
    `/dml-policies/${encodeURIComponent(id)}`,
    { method: 'DELETE', body: { rowVersion } },
  ),
  managedDmlFieldRules: (dmlPolicyId: string, limit = 100, offset = 0) => request<AdminManagedDmlFieldRulesResponse>(
    `/dml-policies/${encodeURIComponent(dmlPolicyId)}/managed-fields?limit=${limit}&offset=${offset}`,
  ),
  allManagedDmlFieldRules: (dmlPolicyId: string) => loadAllManagedDmlFieldRules(dmlPolicyId),
  createManagedDmlFieldRule: (dmlPolicyId: string, input: AdminManagedDmlFieldRuleCreateInput) => request<ManagedDmlFieldRuleRecord>(
    `/dml-policies/${encodeURIComponent(dmlPolicyId)}/managed-fields`,
    { method: 'POST', body: input },
  ),
  updateManagedDmlFieldRule: (
    dmlPolicyId: string,
    id: string,
    input: AdminManagedDmlFieldRuleUpdateInput,
  ) => request<ManagedDmlFieldRuleRecord>(
    `/dml-policies/${encodeURIComponent(dmlPolicyId)}/managed-fields/${encodeURIComponent(id)}`,
    { method: 'PUT', body: input },
  ),
  disableManagedDmlFieldRule: (dmlPolicyId: string, id: string, rowVersion: string) => request<ManagedDmlFieldRuleRecord>(
    `/dml-policies/${encodeURIComponent(dmlPolicyId)}/managed-fields/${encodeURIComponent(id)}/disable`,
    { method: 'POST', body: { rowVersion } },
  ),
  deleteManagedDmlFieldRule: (dmlPolicyId: string, id: string, rowVersion: string) => request<Readonly<{ deleted: true }>>(
    `/dml-policies/${encodeURIComponent(dmlPolicyId)}/managed-fields/${encodeURIComponent(id)}`,
    { method: 'DELETE', body: { rowVersion } },
  ),
  diagnostic: () => request<DiagnosticPageDto>('/diagnostic'),
  updateDiagnostic: (input: AdminDiagnosticConfigUpdateInput) => request<DiagnosticConfigRecord>(
    '/diagnostic',
    { method: 'PUT', body: input },
  ),
  verifyDiagnostic: () => request<DiagnosticVerificationDto>('/diagnostic/verify', { method: 'POST' }),
  audits: (filters: AuditFilters) => request<AdminAuditsResponse>(`/audits?${auditSearch(filters)}`),
  audit: (id: string) => request<AuditRecord>(`/audits/${encodeURIComponent(id)}`),
  auditTrace: (id: string) => request<AdminAuditTraceDto>(`/audits/${encodeURIComponent(id)}/trace`),
  auditPayload: (id: string) => request<AuditPayloadEvidenceRecord>(`/audit-payloads/${encodeURIComponent(id)}`),
  /**
   * DSH-01 standard scenarios, through the Console alias under `/admin/api/dsh`. The prefix keeps
   * the ADR-0034 module gate and the Admin CSRF rules in force; the plugin's own `/api/dsh`
   * surface is token-authenticated and is never called from this console.
   *
   * `businessSystem` asks the server for one workspace (exact, case-insensitive). The Console page
   * leaves it unset and filters the already-loaded catalogue locally so the search box and the
   * workspace chip stay instant; the parameter is what a scoped caller or a script would use.
   */
  dshScenarios: (includeArchived = true, businessSystem?: string) => request<DshScenarioListResponse>(
    `/dsh/scenarios?includeArchived=${includeArchived ? 'true' : 'false'}&includeDeleted=false${
      businessSystem ? `&businessSystem=${encodeURIComponent(businessSystem)}` : ''}`,
  ),
  createDshScenario: (input: DshScenarioWriteBody) => request<DshScenarioResponse>(
    '/dsh/scenarios',
    { method: 'POST', body: input },
  ),
  updateDshScenario: (scenarioId: string, input: DshScenarioPatchBody) => request<DshScenarioResponse>(
    `/dsh/scenarios/${encodeURIComponent(scenarioId)}`,
    { method: 'PUT', body: input },
  ),
  deleteDshScenario: (scenarioId: string) => request<DshDeletedScenarioResponse>(
    `/dsh/scenarios/${encodeURIComponent(scenarioId)}`,
    { method: 'DELETE' },
  ),
  uploadDshAttachment: (scenarioId: string, input: DshAttachmentBody) => request<DshAttachmentMutationResponse>(
    `/dsh/scenarios/${encodeURIComponent(scenarioId)}/attachments`,
    { method: 'POST', body: input },
  ),
  deleteDshAttachment: (scenarioId: string, attachmentId: string) => request<DshScenarioResponse>(
    `/dsh/scenarios/${encodeURIComponent(scenarioId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: 'DELETE' },
  ),
  /** Download URLs are same-origin Console paths, so the session cookie travels with the click. */
  dshAttachmentUrl: (scenarioId: string, attachmentId: string) =>
    `${API_BASE}/dsh/scenarios/${encodeURIComponent(scenarioId)}/attachments/${encodeURIComponent(attachmentId)}`,
  systemStatus: () => request<SystemStatusDto>('/system/status'),
  runtimeSettings: () => request<readonly RuntimeSettingRecord[]>('/system/settings'),
  updateRuntimeSetting: (key: RuntimeSettingKey, value: unknown, rowVersion?: string) => request<RuntimeSettingRecord>(
    `/system/settings/${encodeURIComponent(key)}`,
    { method: 'PUT', body: { value, rowVersion: rowVersion ?? null } },
  ),
});

type RequestOptions = Readonly<{
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  skipCsrf?: boolean;
}>;

async function request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && !options.skipCsrf && csrfToken) headers['X-SFoA-CSRF-Token'] = csrfToken;
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: 'include',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const payload = await readPayload(response);
  if (!response.ok) {
    const parsed = parseApiError(payload);
    if (response.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    throw new ApiError(response.status, parsed.code, parsed.message, parsed.correlationId, parsed.issues);
  }
  return payload as T;
}

async function readPayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(response.status || 500, 'MCP_ADMIN_RESPONSE_INVALID', 'The Admin API returned an invalid JSON response.');
  }
}

function parseApiError(value: unknown): Readonly<{
  code: string;
  message: string;
  correlationId?: string;
  issues: readonly Readonly<{ path: string; message: string }>[];
}> {
  if (!isRecord(value) || !isRecord(value.error)) {
    return Object.freeze({
      code: 'MCP_ADMIN_REQUEST_FAILED',
      message: 'The Admin API returned no structured response. Verify /admin/api/ready and restart the P5 services after stopping stale processes.',
      issues: Object.freeze([]),
    });
  }
  const code = typeof value.error.code === 'string' ? value.error.code : 'MCP_ADMIN_REQUEST_FAILED';
  const message = typeof value.error.message === 'string' ? value.error.message : 'The Admin request failed safely.';
  const correlationId = typeof value.correlationId === 'string' ? value.correlationId : undefined;
  const issues = Array.isArray(value.error.issues)
    ? value.error.issues.filter(isIssue).slice(0, 20).map((issue) => Object.freeze({ path: issue.path, message: issue.message }))
    : [];
  return Object.freeze({ code, message, ...(correlationId ? { correlationId } : {}), issues: Object.freeze(issues) });
}

function isIssue(value: unknown): value is Readonly<{ path: string; message: string }> {
  return isRecord(value) && typeof value.path === 'string' && typeof value.message === 'string';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function auditSearch(filters: AuditFilters): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.toString();
}

async function loadAllDmlPolicies(): Promise<readonly DmlPolicyRecord[]> {
  const items: DmlPolicyRecord[] = [];
  let offset = 0;
  for (let page = 0; page < 100; page += 1) {
    const response = await request<AdminDmlPoliciesResponse>(`/dml-policies?limit=100&offset=${offset}`);
    items.push(...response.items);
    if (!response.hasMore) return Object.freeze(items);
    if (response.nextOffset === null || response.nextOffset <= offset) {
      throw new ApiError(500, 'MCP_ADMIN_RESPONSE_INVALID', 'The Admin API returned an invalid DML policy cursor.');
    }
    offset = response.nextOffset;
  }
  throw new ApiError(500, 'MCP_ADMIN_REQUEST_FAILED', 'The DML policy catalog exceeded the bounded Admin instruction-generator limit.');
}

async function loadAllManagedDmlFieldRules(dmlPolicyId: string): Promise<readonly ManagedDmlFieldRuleRecord[]> {
  const items: ManagedDmlFieldRuleRecord[] = [];
  let offset = 0;
  for (let page = 0; page < 100; page += 1) {
    const response = await request<AdminManagedDmlFieldRulesResponse>(
      `/dml-policies/${encodeURIComponent(dmlPolicyId)}/managed-fields?limit=100&offset=${offset}`,
    );
    items.push(...response.items);
    if (!response.hasMore) return Object.freeze(items);
    if (response.nextOffset === null || response.nextOffset <= offset) {
      throw new ApiError(500, 'MCP_ADMIN_RESPONSE_INVALID', 'The Admin API returned an invalid managed field cursor.');
    }
    offset = response.nextOffset;
  }
  throw new ApiError(500, 'MCP_ADMIN_REQUEST_FAILED', 'The managed field catalog exceeded the bounded Admin instruction-generator limit.');
}

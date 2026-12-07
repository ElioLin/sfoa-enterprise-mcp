import { z } from 'zod';

export const controlPlaneModeSchema = z.enum(['env', 'mysql']);
export type ControlPlaneMode = z.infer<typeof controlPlaneModeSchema>;

export const IDENTITY_SOURCES = ['INTERNAL_SERVICE_HEADER', 'USER_BOUND_TOKEN', 'BUNTU_TOKEN', 'WECOM_HEADER'] as const;
export type IdentitySource = (typeof IDENTITY_SOURCES)[number];

export const IDENTITY_CREDENTIAL_TYPES = ['USER_BOUND'] as const;
export type IdentityCredentialType = (typeof IDENTITY_CREDENTIAL_TYPES)[number];
export const IDENTITY_CREDENTIAL_STATUSES = ['ACTIVE', 'REVOKED'] as const;
export type IdentityCredentialStatus = (typeof IDENTITY_CREDENTIAL_STATUSES)[number];

export const platformUserIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((value) => !/[\u0000-\u001F\u007F]/u.test(value), 'must not contain control characters');
/**
 * Human-readable display name (用户名称) shown in the Admin identity-route list.
 * Unlike `platformUserId`, it is a label, not an authenticated identity, so
 * normal whitespace (spaces) and non-ASCII text are allowed.
 */
export const userNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((value) => !/[\u0000-\u001F\u007F]/u.test(value), 'must not contain control characters');
export const salesforceUsernameSchema = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .refine((value) => !/\s|[\u0000-\u001F\u007F]/u.test(value), 'must not contain whitespace or control characters');
export const toolNameSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u);
export const salesforceApiIdentifierSchema = z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{0,127}$/u);
export const objectApiNameSchema = salesforceApiIdentifierSchema;
export const fieldApiNameSchema = salesforceApiIdentifierSchema;
export const remarkSchema = z.string().trim().max(512).nullable().default(null);
export const rowVersionSchema = z.string().regex(/^[1-9][0-9]{0,19}$/u);
export const idSchema = z.string().regex(/^[1-9][0-9]{0,19}$/u);

export type IdentityRouteRecord = Readonly<{
  id: string;
  platformUserId: string;
  userName: string;
  salesforceUsername: string;
  enabled: boolean;
  /**
   * DSH-01: the platform user may publish, edit and delete DSH plugin standard scenarios.
   *
   * This is a capability of the *platform user*, not of the Salesforce account: it is read from
   * exactly this route row by the plugin permission probe and by every write endpoint, and it is
   * never derived from `enabled` or from the CRM username. Disabling a route does not clear the
   * flag, but a disabled route grants nothing because the resolver only honours enabled routes.
   */
  canManageDshScenarios: boolean;
  remark: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

export type IdentityCredentialRecord = Readonly<{
  id: string;
  identityRouteId: string;
  credentialType: IdentityCredentialType;
  tokenHash: string;
  tokenCiphertext: string | null;
  tokenLast4: string;
  status: IdentityCredentialStatus;
  generatedAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

export type ToolControlRecord = Readonly<{
  id: string;
  toolName: string;
  enabled: boolean;
  remark: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

export type DmlPolicyRecord = Readonly<{
  id: string;
  objectApiName: string;
  allowCreate: boolean;
  allowUpdate: boolean;
  /**
   * Whether `upload_files_to_record` may attach files to records of this object.
   *
   * Independent of `allowCreate` / `allowUpdate` by design: attaching a file to an
   * existing record is not a CREATE and is not a field UPDATE, and an object may
   * legitimately permit one without the others. It is never computed from them.
   */
  attachmentEnabled: boolean;
  enabled: boolean;
  remark: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

export const ATTACHMENT_STAGING_STATES = ['STAGED', 'CONSUMED', 'EXPIRED', 'FAILED', 'UPLOADING', 'OUTCOME_UNKNOWN', 'RETRYABLE'] as const;
export type AttachmentStagingState = (typeof ATTACHMENT_STAGING_STATES)[number];

/**
 * One inbound file held by the SFOA Attachment Ingress between the channel that
 * received it and the Salesforce upload that will publish it.
 *
 * This row is infrastructure evidence, not a business record: it holds no file
 * bytes, and `stagedPath` is the controlled location the ingress owns. Whether the
 * file is *acceptable* to Salesforce is never decided here — Salesforce is the final
 * acceptance authority, so no extension, MIME or size rule is mirrored into this row.
 */
export type AttachmentStagingRecord = Readonly<{
  id: string;
  attachmentRef: string;
  /** The platform user the ref belongs to. A ref is only resolvable by its owner. */
  platformUserId: string;
  sourceChannel: string;
  runId: string | null;
  fileName: string;
  mimeType: string | null;
  byteSize: number;
  contentSha256: string;
  stagedPath: string;
  state: AttachmentStagingState;
  failureCode: string | null;
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
  /** Removing retained bytes must not erase an unknown publication outcome. */
  bytesRemovedAt: string | null;
}>;

/**
 * DSH Standard Scenarios (DSH-01).
 *
 * The lifecycle is a soft-delete state machine, never a physical delete of the scenario row:
 * `PUBLISHED` is what the plugin installs, `ARCHIVED` keeps the row (and its attachments) for the
 * Admin Console but removes it from the plugin's installable list, and `DELETED` is the tombstone
 * the plugin needs in `deletedScenarioIds` to uninstall a scenario it already copied locally.
 */
export const DSH_SCENARIO_STATUSES = ['PUBLISHED', 'ARCHIVED', 'DELETED'] as const;
export type DshScenarioStatus = (typeof DSH_SCENARIO_STATUSES)[number];

/**
 * DSH-02: who may see a published scenario.
 *
 * `ALL` is the company-wide default and is what every scenario published before this feature
 * carries. `RESTRICTED` resolves to the union of its business units and its explicit allow-list;
 * there is deliberately no deny-list, because a person who matches nothing simply does not see the
 * scenario and never has to be enumerated to be excluded.
 */
export const DSH_SCENARIO_SCOPE_MODES = ['ALL', 'RESTRICTED'] as const;
export type DshScenarioScopeMode = (typeof DSH_SCENARIO_SCOPE_MODES)[number];

/** A scenario's visibility scope, mirrored into `scenarioPayload` for the plugin's `pick()`. */
export type DshScenarioScope = Readonly<{
  scopeMode: DshScenarioScopeMode;
  /** Business-unit API codes; matched exactly against the caller's own `businessUnitApi`. */
  businessUnitApis: readonly string[];
  /** Additional per-person grants; matched against the caller's platform user id. */
  allowedPlatformUserIds: readonly string[];
}>;

/**
 * A business unit is master data, not a free-text tag.
 *
 * `businessUnitApi` is the only value any decision compares; `label` is presentation and may be
 * renamed at will without moving access. That split is why an operator can fix a typo in a display
 * name without re-checking every scenario grant.
 */
export type BusinessUnitRecord = Readonly<{
  id: string;
  businessUnitApi: string;
  label: string;
  enabled: boolean;
  remark: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

export const PLATFORM_USER_SOURCES = ['MANUAL', 'ROUTE_AUTO', 'ROUTE_BACKFILL', 'SELF_REGISTERED'] as const;
export type PlatformUserSource = (typeof PLATFORM_USER_SOURCES)[number];

/**
 * The platform-user registry (DSH-02).
 *
 * This row answers "who is this person, which business unit, may they use the platform at all". It
 * is a superset of `IdentityRouteRecord`: a Salesforce user has both, a non-Salesforce user has only
 * this one and no route, credential or CRM account. Neither row grants anything on behalf of the
 * other — `businessUnitApi` decides scenario visibility, the route decides MCP tool execution.
 *
 * `businessUnitApi: null` means registered but not yet classified, and such a user sees only
 * always-visible scenarios. It is never treated as "belongs to every business unit".
 */
export type PlatformUserRecord = Readonly<{
  id: string;
  platformUserId: string;
  userName: string;
  businessUnitApi: string | null;
  enabled: boolean;
  source: PlatformUserSource;
  remark: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

/**
 * The marker every standard scenario carries inside `scenarioPayload`. The server writes it on
 * create and re-asserts it on every edit, so a client cannot turn a company standard into an
 * editable local scenario by sending a different payload.
 */
export const DSH_SCENARIO_SOURCE_TYPE = 'COMPANY_STANDARD';

/** Download paths are relative to the Control Plane origin; the plugin owns its own base URL. */
export function dshScenarioDownloadPath(scenarioId: string, attachmentId: string): string {
  return `/api/dsh/scenarios/${encodeURIComponent(scenarioId)}/attachments/${encodeURIComponent(attachmentId)}`;
}

export type DshScenarioAttachmentMeta = Readonly<{
  attachmentId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  /** Relative download path; present on every row this build writes or reads. */
  downloadUrl: string;
}>;

export type DshStandardScenarioRecord = Readonly<{
  scenarioId: string;
  title: string;
  category: string;
  /**
   * DSH-01.1: the business system whose workspace the scenario opens into (`CRM`, `TAPD`, or a
   * custom name). A first-class, queryable field: the plugin validates it as a directory name, so
   * the server bounds it to 1-32 characters and refuses path separators.
   *
   * Always present and always equal to `scenarioPayload.businessSystem` on a record this build
   * writes — the payload copy exists only because the plugin's `pick()` reads it first.
   */
  businessSystem: string;
  description: string;
  /** Semantic label owned by the server: `x.y.z` with a monotonic patch segment. */
  version: string;
  /** Integer revision owned by the server: +1 on every edit, attachment change and delete. */
  revision: number;
  scenarioPayload: unknown;
  presetAttachments: readonly DshScenarioAttachmentMeta[];
  status: DshScenarioStatus;
  /**
   * DSH-02 visibility. Kept on the record (not only in the payload) because every list read filters
   * on it in SQL; `scopeMode === 'ALL'` short-circuits without touching either grant table.
   */
  scopeMode: DshScenarioScopeMode;
  /** Business units this scenario is granted to. Empty for `ALL`, and allowed to be empty only when
   * `allowedPlatformUserIds` is non-empty — a RESTRICTED scenario with no grant is unreachable. */
  businessUnitApis: readonly string[];
  /**
   * Explicit per-person grants. Only an administrator sees this list; the plugin-facing serialiser
   * blanks it so one user's employee id is never disclosed to another.
   */
  allowedPlatformUserIds: readonly string[];
  createdByPlatformUid: string;
  createdByCrmUser: string | null;
  updatedByPlatformUid: string;
  createdAt: string;
  updatedAt: string;
}>;

export type DshScenarioFileMetaRecord = Readonly<{
  attachmentId: string;
  scenarioId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  createdAt: string;
}>;

export type DshScenarioFileContentRecord = DshScenarioFileMetaRecord & Readonly<{
  content: Buffer;
}>;

export const MANAGED_DML_FIELD_STRATEGIES = ['PLATFORM_USER_LOOKUP', 'AI_CREATED_MARKER', 'PLATFORM_USER_LOOKUP_FALLBACK'] as const;
export const managedDmlFieldStrategySchema = z.enum(MANAGED_DML_FIELD_STRATEGIES);
export type ManagedDmlFieldStrategy = z.infer<typeof managedDmlFieldStrategySchema>;

export const MANAGED_DML_FIELD_SAFE_STRATEGIES = Object.freeze({
  PLATFORM_USER_LOOKUP: 'PLATFORM_IDENTITY',
  AI_CREATED_MARKER: 'AI_CREATED_MARKER',
  PLATFORM_USER_LOOKUP_FALLBACK: 'PLATFORM_IDENTITY_FALLBACK',
} as const satisfies Record<ManagedDmlFieldStrategy, string>);

export type ManagedDmlFieldRuleRecord = Readonly<{
  id: string;
  dmlPolicyId: string;
  targetFieldApiName: string;
  strategy: ManagedDmlFieldStrategy;
  applyOnCreate: boolean;
  applyOnUpdate: boolean;
  lookupObjectApiName: string | null;
  lookupMatchFieldApiName: string | null;
  enabled: boolean;
  remark: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

export const diagnosticVerificationStatusSchema = z.enum(['NOT_VERIFIED', 'PASS', 'FAIL', 'NOT_TESTED']);
export type DiagnosticVerificationStatus = z.infer<typeof diagnosticVerificationStatusSchema>;

export type DiagnosticConfigRecord = Readonly<{
  id: '1';
  salesforceUsername: string;
  enabled: boolean;
  verificationStatus: DiagnosticVerificationStatus;
  lastVerifiedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessageSafe: string | null;
  testMetadataType: string | null;
  testMetadataFullName: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}>;

export const RUNTIME_SETTING_KEYS = ['auditRetentionDays', 'adminDefaultPageSize', 'dynamicFormsObjectPolicies', 'integrationDefaultSalesforceAppDeveloperName'] as const;
export const dynamicFormsObjectPoliciesSchema = z.array(z.object({
  objectApiName: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,127}$/u),
  mode: z.enum(['OFF', 'SHADOW', 'ENFORCE']),
  defaultApp: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,254}$/u).nullable().optional(),
}).strict()).max(25).refine((rows) => new Set(rows.map((row) => row.objectApiName.toLowerCase())).size === rows.length,
  'Object policies must be unique; global/wildcard ENFORCE is not supported');
export type RuntimeSettingKey = (typeof RUNTIME_SETTING_KEYS)[number];

export type RuntimeSettingRecord = Readonly<{
  settingKey: RuntimeSettingKey;
  settingValue: unknown;
  rowVersion: string;
  updatedAt: string;
}>;

export type AuditResult = 'PASS' | 'ERROR' | 'BLOCKED';
export type AuditOutcome = 'SUCCESS' | 'FAILED' | 'DENIED' | 'UNKNOWN';
export type AuditChannel = 'MCP' | 'ADMIN';

export const AUDIT_KINDS = ['MCP_TOOL_CALL', 'ADMIN_ACTION', 'IDENTITY_VALIDATION', 'RUNTIME_EVENT'] as const;
export const auditKindSchema = z.enum(AUDIT_KINDS);
export type AuditKind = z.infer<typeof auditKindSchema>;

export const AUDIT_INTEGRITY_STATUSES = ['COMPLETE', 'PARTIAL', 'DEGRADED'] as const;
export const auditIntegrityStatusSchema = z.enum(AUDIT_INTEGRITY_STATUSES);
export type AuditIntegrityStatus = z.infer<typeof auditIntegrityStatusSchema>;

export const AUDIT_EVENT_CATEGORIES = [
  'MCP', 'IDENTITY', 'ROUTING', 'GOVERNANCE', 'TOOL', 'SALESFORCE', 'INTERNAL', 'AUDIT',
] as const;
export const auditEventCategorySchema = z.enum(AUDIT_EVENT_CATEGORIES);
export type AuditEventCategory = z.infer<typeof auditEventCategorySchema>;

export const AUDIT_EVENT_STATUSES = ['STARTED', 'SUCCESS', 'FAILED', 'BLOCKED', 'SKIPPED', 'UNKNOWN'] as const;
export const auditEventStatusSchema = z.enum(AUDIT_EVENT_STATUSES);
export type AuditEventStatus = z.infer<typeof auditEventStatusSchema>;

export const SALESFORCE_API_CATEGORIES = [
  'OAUTH', 'REST_API', 'UI_API', 'TOOLING_API', 'COMPOSITE_API', 'BULK_API',
  'APEX_REST_API', 'METADATA_API', 'SOAP_API', 'SALESFORCE_CLI', 'UNKNOWN',
] as const;
export const salesforceApiCategorySchema = z.enum(SALESFORCE_API_CATEGORIES);
export type SalesforceApiCategory = z.infer<typeof salesforceApiCategorySchema>;

export const SALESFORCE_API_TRANSPORT_KINDS = ['HTTP', 'JSFORCE', 'SALESFORCE_CLI', 'OFFICIAL_PROVIDER', 'OTHER'] as const;
export const salesforceApiTransportKindSchema = z.enum(SALESFORCE_API_TRANSPORT_KINDS);
export type SalesforceApiTransportKind = z.infer<typeof salesforceApiTransportKindSchema>;

export const SALESFORCE_API_VISIBILITIES = ['EXACT_HTTP', 'OPERATION_ONLY'] as const;
export const salesforceApiVisibilitySchema = z.enum(SALESFORCE_API_VISIBILITIES);
export type SalesforceApiVisibility = z.infer<typeof salesforceApiVisibilitySchema>;

export const AUDITED_HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export const auditedHttpMethodSchema = z.enum(AUDITED_HTTP_METHODS);
export type AuditedHttpMethod = z.infer<typeof auditedHttpMethodSchema>;

export const SALESFORCE_API_RESULTS = ['SUCCESS', 'FAILED', 'UNKNOWN'] as const;
export const salesforceApiResultSchema = z.enum(SALESFORCE_API_RESULTS);
export type SalesforceApiResult = z.infer<typeof salesforceApiResultSchema>;

export const AUDIT_PAYLOAD_TYPES = [
  'UI_CONTEXT',
  'MCP_REQUEST', 'MCP_RESPONSE', 'SALESFORCE_REQUEST', 'SALESFORCE_RESPONSE', 'ERROR_RESPONSE',
] as const;
export const auditPayloadTypeSchema = z.enum(AUDIT_PAYLOAD_TYPES);
export type AuditPayloadType = z.infer<typeof auditPayloadTypeSchema>;

export const auditSequenceSchema = z.number().int().min(1).max(4_294_967_295);
export const auditEventTypeSchema = z.string().trim().regex(/^[A-Z][A-Z0-9_]{0,63}$/u);
export const auditEventNameSchema = z.string().trim().min(1).max(128);
export const auditPurposeSchema = z.string().trim().min(1).max(256);
export const auditQueryTypeSchema = z.string().trim().regex(/^[A-Z][A-Z0-9_]{0,63}$/u);
export const auditContentTypeSchema = z.string().trim().min(1).max(128);

export type AuditRecord = Readonly<{
  id: string;
  publicAuditId: string;
  auditKind: AuditKind;
  occurredAt: string;
  startedAt: string | null;
  completedAt: string | null;
  correlationId: string;
  channel: AuditChannel;
  clientId: string | null;
  actorAdmin: string | null;
  platformUserId: string | null;
  salesforceUsername: string | null;
  executionRole: 'USER' | 'DIAGNOSTIC' | null;
  identitySource: IdentitySource | null;
  identityCredentialId: string | null;
  toolName: string | null;
  operation: string | null;
  objectApiName: string | null;
  recordId: string | null;
  result: AuditResult;
  outcome: AuditOutcome | null;
  errorCode: string | null;
  errorMessageSafe: string | null;
  auditIntegrityStatus: AuditIntegrityStatus;
  durationMs: number | null;
  requestSummary: unknown;
  responseSummary: unknown;
  createdAt: string;
}>;

export type AuditEventRecord = Readonly<{
  id: string;
  auditId: string;
  sequence: number;
  parentEventId: string | null;
  eventCategory: AuditEventCategory;
  eventType: string;
  eventName: string;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  status: AuditEventStatus;
  errorCode: string | null;
  safeSummary: unknown;
  createdAt: string;
}>;

export type SalesforceApiCallRecord = Readonly<{
  id: string;
  publicApiCallId: string;
  auditId: string;
  auditEventId: string | null;
  sequence: number;
  salesforceUsername: string | null;
  transportKind: SalesforceApiTransportKind;
  visibility: SalesforceApiVisibility;
  apiCategory: SalesforceApiCategory;
  httpMethod: AuditedHttpMethod | null;
  endpoint: string | null;
  requestUrl: string | null;
  host: string | null;
  endpointPath: string | null;
  operationName: string | null;
  apiVersion: string | null;
  purpose: string;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  httpStatus: number | null;
  result: SalesforceApiResult;
  salesforceErrorCode: string | null;
  salesforceErrorMessageSafe: string | null;
  requestSizeBytes: string | null;
  responseSizeBytes: string | null;
  contentType: string | null;
  queryType: string | null;
  soqlStatementSafe: string | null;
  totalSize: number | null;
  returnedRecords: number | null;
  done: boolean | null;
  hasNextRecords: boolean | null;
  dmlOperation: 'CREATE' | 'UPDATE' | null;
  objectApiName: string | null;
  recordId: string | null;
  requestedFields: unknown;
  managedFields: unknown;
  submittedFields: unknown;
  createdAt: string;
}>;

export type AuditPayloadEvidenceSummaryRecord = Readonly<{
  id: string;
  auditId: string;
  salesforceApiCallId: string | null;
  auditEventId: string | null;
  payloadType: AuditPayloadType;
  contentType: string;
  originalSizeBytes: string | null;
  storedSizeBytes: number;
  truncated: boolean;
  contentSha256: string | null;
  createdAt: string;
}>;

export type AuditPayloadEvidenceRecord = AuditPayloadEvidenceSummaryRecord & Readonly<{
  safePayload: string | null;
}>;

export type Page<T> = Readonly<{
  items: readonly T[];
  limit: number;
  offset: number;
  count: number;
  hasMore: boolean;
  nextOffset: number | null;
}>;

export type TotalPage<T> = Page<T> & Readonly<{ total: number }>;

export type RuntimeDiscoveryPolicySnapshot = Readonly<{
  mode: ControlPlaneMode;
  loadedAt: string;
  enabledTools: readonly string[];
  dmlPolicies: readonly DmlPolicyRecord[];
  managedDmlFieldRules: readonly ManagedDmlFieldRuleRecord[];
  diagnostic: DiagnosticConfigRecord | null;
  runtimeSettings: Readonly<Partial<Record<RuntimeSettingKey, unknown>>>;
}>;

export type RequestPolicySnapshot = RuntimeDiscoveryPolicySnapshot & Readonly<{
  identityRoute: IdentityRouteRecord | null;
}>;

export function normalizeSalesforceUsername(value: string): string {
  return value.trim().toLocaleLowerCase('en-US');
}

export function freezeSnapshot<T extends RuntimeDiscoveryPolicySnapshot>(snapshot: T): T {
  return Object.freeze({
    ...snapshot,
    enabledTools: Object.freeze([...snapshot.enabledTools]),
    dmlPolicies: Object.freeze([...snapshot.dmlPolicies]),
    managedDmlFieldRules: Object.freeze(snapshot.managedDmlFieldRules.map((rule) => Object.freeze({ ...rule }))),
    runtimeSettings: Object.freeze({ ...snapshot.runtimeSettings }),
  });
}

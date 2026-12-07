import { z } from 'zod';
import {
  dynamicFormsObjectPoliciesSchema,
  fieldApiNameSchema,
  idSchema,
  auditIntegrityStatusSchema,
  auditKindSchema,
  managedDmlFieldStrategySchema,
  objectApiNameSchema,
  platformUserIdSchema,
  remarkSchema,
  rowVersionSchema,
  salesforceUsernameSchema,
  toolNameSchema,
  userNameSchema,
  type AuditRecord,
  type AuditEventRecord,
  type AuditPayloadEvidenceSummaryRecord,
  type BusinessUnitRecord,
  type PlatformUserRecord,
  type SalesforceApiCallRecord,
  type DiagnosticConfigRecord,
  type DmlPolicyRecord,
  type IdentityRouteRecord,
  type ManagedDmlFieldRuleRecord,
  type Page,
  type TotalPage,
  type RuntimeSettingRecord,
} from './contracts.js';
import { dshBusinessUnitApiSchema } from './dsh-scenario-contracts.js';

export const ADMIN_API_PREFIX = '/admin/api';
export const ADMIN_CSRF_HEADER = 'x-sfoa-csrf-token';

/**
 * ADR-0034: the Console modules. Each module id is the Admin Web route without its
 * leading slash, so the navigation order and the module list need no separate mapping table.
 * `SFOA_ADMIN_ADDITIONAL_ACCOUNTS_JSON` grants an explicit subset of these ids; the bootstrap
 * Admin account from `SFOA_ADMIN_USERNAME` always holds all of them. This list is a contract:
 * adding a module here without adding its path set in the Admin API fails closed (403), and
 * the Admin Web renders only navigation entries whose id the session actually carries.
 */
export const ADMIN_MODULE_IDS = [
  'dashboard',
  'identity-routes',
  // DSH-02: the two registers scenario visibility is resolved from. They are separate modules on
  // purpose — a business unit is master data, a platform user is a person — and neither is part of
  // the identity route, which only ever answers "which Salesforce account does this person run as".
  // They sit next to the route page because together the three answer "who can use this platform":
  // the route adds a CRM binding, the profile answers for people who have none.
  'platform-users',
  'business-units',
  // DSH-01: the DSH standard-scenario catalogue. It comes after the registers because every scope
  // decision on that page selects from them.
  'standard-scenarios',
  'tool-governance',
  'dml-policies',
  'diagnostic',
  'ui-context',
  'audit',
  'system',
  'agent-integration',
] as const;

export const adminModuleIdSchema = z.enum(ADMIN_MODULE_IDS);
export type AdminModuleId = z.infer<typeof adminModuleIdSchema>;

export const adminLoginInputSchema = z.object({
  username: z.string().trim().min(1).max(128),
  password: z.string().min(1).max(1024),
}).strict();

export const adminIdPathSchema = idSchema;
export const adminToolNamePathSchema = toolNameSchema;

export const adminPaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}).strict();

export const adminIdentityRouteListQuerySchema = z.object({
  keyword: z.string().trim().max(320).optional().transform((value) => value || undefined),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}).strict();

const optionalRemarkSchema = remarkSchema.optional().transform((value) => value ?? null);

/**
 * DSH-01: `canManageDshScenarios` is the platform user's standard-scenario capability.
 *
 * It is optional on create (an import or script that does not know about the capability creates a
 * route without it — an omitted grant is never an implied grant) and mandatory on update, so an
 * edit can never clear the flag by leaving it out.
 */
export const adminIdentityRouteCreateSchema = z.object({
  platformUserId: platformUserIdSchema,
  userName: userNameSchema,
  salesforceUsername: salesforceUsernameSchema,
  enabled: z.boolean(),
  canManageDshScenarios: z.boolean().optional().transform((value) => value ?? false),
  remark: optionalRemarkSchema,
}).strict();

export const adminIdentityRouteUpdateSchema = z.object({
  platformUserId: platformUserIdSchema,
  userName: userNameSchema,
  salesforceUsername: salesforceUsernameSchema,
  enabled: z.boolean(),
  canManageDshScenarios: z.boolean(),
  remark: optionalRemarkSchema,
  rowVersion: rowVersionSchema,
}).strict();

export const ADMIN_IDENTITY_ROUTE_BATCH_MAX = 200;

export const adminIdentityRouteBatchCreateSchema = z.object({
  routes: z.array(adminIdentityRouteCreateSchema).min(1).max(ADMIN_IDENTITY_ROUTE_BATCH_MAX),
}).strict();

export const adminIdentityRouteBatchVerifySchema = z.object({
  ids: z.array(idSchema).min(1).max(ADMIN_IDENTITY_ROUTE_BATCH_MAX),
}).strict();

export const adminSoftDisableSchema = z.object({
  rowVersion: rowVersionSchema,
}).strict();

/**
 * DSH-02 business units.
 *
 * `businessUnitApi` is absent from the update contract on purpose: it is the matching key, and an
 * operator who changes it would silently revoke every scenario granted under the old code. Renaming
 * is a `label` change.
 */
export const adminBusinessUnitCreateSchema = z.object({
  businessUnitApi: dshBusinessUnitApiSchema,
  label: z.string().trim().min(1).max(128),
  enabled: z.boolean(),
  remark: optionalRemarkSchema,
}).strict();

export const adminBusinessUnitUpdateSchema = z.object({
  label: z.string().trim().min(1).max(128),
  enabled: z.boolean(),
  remark: optionalRemarkSchema,
  rowVersion: rowVersionSchema,
}).strict();

export const adminBusinessUnitListQuerySchema = z.object({
  includeDisabled: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
}).strict();

/**
 * DSH-02 platform users.
 *
 * `platformUserId` is the same external identifier the identity route uses, so a person is one row
 * in each register rather than two rows in one. It is immutable after creation for the same reason
 * as the business-unit code: it is what every stored grant compares against.
 */
const optionalBusinessUnitApiSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().max(64).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u).nullable().optional(),
).transform((value) => value ?? null);

export const adminPlatformUserCreateSchema = z.object({
  platformUserId: platformUserIdSchema,
  userName: userNameSchema,
  businessUnitApi: optionalBusinessUnitApiSchema,
  enabled: z.boolean(),
  remark: optionalRemarkSchema,
}).strict();

export const adminPlatformUserUpdateSchema = z.object({
  userName: userNameSchema,
  businessUnitApi: optionalBusinessUnitApiSchema,
  enabled: z.boolean(),
  remark: optionalRemarkSchema,
  rowVersion: rowVersionSchema,
}).strict();

export const adminPlatformUserListQuerySchema = z.object({
  keyword: z.string().trim().max(320).optional().transform((value) => value || undefined),
  businessUnitApi: z.string().trim().max(64).optional().transform((value) => value || undefined),
  /** DSH-02.2: the operator's queue of self-registered profiles that still need a business unit. */
  unclassified: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  includeDisabled: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}).strict();

export const ADMIN_PLATFORM_USER_BATCH_MAX = 500;

/**
 * Bulk import: one row per person, `platformUserId,userName,businessUnitApi`.
 *
 * Parsed as text rather than as a JSON array of objects because the Console page accepts a pasted
 * spreadsheet block, which is what operators actually have. A blank business-unit column is allowed
 * — "registered but not yet classified" is a real and expected state.
 */
export const adminPlatformUserImportSchema = z.object({
  csv: z.string().min(1).max(100_000),
}).strict();

export const adminIdentityCredentialRegenerateSchema = z.object({
  credentialId: idSchema.nullable(),
  credentialRowVersion: rowVersionSchema.nullable(),
  routeRowVersion: rowVersionSchema,
}).strict().superRefine((value, context) => {
  if (Boolean(value.credentialId) !== Boolean(value.credentialRowVersion)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['credentialId'],
      message: 'credentialId and credentialRowVersion must both be supplied or both be null.',
    });
  }
});

export const adminToolControlUpdateSchema = z.object({
  enabled: z.boolean(),
  remark: optionalRemarkSchema,
  rowVersion: rowVersionSchema.nullable().optional(),
}).strict();

const dmlFields = {
  objectApiName: objectApiNameSchema,
  allowCreate: z.boolean(),
  allowUpdate: z.boolean(),
  attachmentEnabled: z.boolean(),
  enabled: z.boolean(),
  remark: optionalRemarkSchema,
} as const;

/**
 * An enabled policy must grant something. Attachment counts on its own: an object that
 * only accepts files (never a CREATE, never a field UPDATE) is a valid and useful policy,
 * so it must not be rejected as an empty one.
 */
const ENABLED_POLICY_REQUIRES_GRANT = {
  code: z.ZodIssueCode.custom,
  message: 'An enabled policy must allow CREATE, UPDATE, attachment upload, or a combination.',
} as const;

export const adminDmlPolicyCreateSchema = z.object(dmlFields).strict().superRefine((value, context) => {
  if (value.enabled && !value.allowCreate && !value.allowUpdate && !value.attachmentEnabled) {
    context.addIssue(ENABLED_POLICY_REQUIRES_GRANT);
  }
});

export const adminDmlPolicyUpdateSchema = z.object({
  ...dmlFields,
  rowVersion: rowVersionSchema,
}).strict().superRefine((value, context) => {
  if (value.enabled && !value.allowCreate && !value.allowUpdate && !value.attachmentEnabled) {
    context.addIssue(ENABLED_POLICY_REQUIRES_GRANT);
  }
});

const optionalApiIdentifierSchema = objectApiNameSchema.nullable().optional().transform((value) => value ?? null);
const managedDmlFieldRuleFields = {
  targetFieldApiName: fieldApiNameSchema,
  strategy: managedDmlFieldStrategySchema,
  applyOnCreate: z.boolean(),
  applyOnUpdate: z.boolean(),
  lookupObjectApiName: optionalApiIdentifierSchema,
  lookupMatchFieldApiName: fieldApiNameSchema.nullable().optional().transform((value) => value ?? null),
  enabled: z.boolean(),
  remark: optionalRemarkSchema,
} as const;

function validateManagedDmlFieldRule(
  value: z.infer<z.ZodObject<typeof managedDmlFieldRuleFields>>,
  context: z.RefinementCtx,
): void {
  if (!value.applyOnCreate && !value.applyOnUpdate) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['applyOnCreate'], message: 'Select CREATE, UPDATE, or both.' });
  }
  if (value.strategy === 'PLATFORM_USER_LOOKUP' || value.strategy === 'PLATFORM_USER_LOOKUP_FALLBACK') {
    if (value.strategy === 'PLATFORM_USER_LOOKUP_FALLBACK' && (!value.applyOnCreate || value.applyOnUpdate)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['applyOnUpdate'], message: 'Platform-user lookup fallback rules apply on CREATE only.' });
    }
    if (!value.lookupObjectApiName) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['lookupObjectApiName'], message: 'Lookup object is required.' });
    }
    if (!value.lookupMatchFieldApiName) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['lookupMatchFieldApiName'], message: 'Lookup match field is required.' });
    }
  } else {
    if (!value.applyOnCreate || value.applyOnUpdate) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['applyOnCreate'],
        message: 'AI-created marker rules apply on CREATE only.',
      });
    }
    if (value.lookupObjectApiName !== null || value.lookupMatchFieldApiName !== null) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['strategy'], message: 'AI-created marker rules do not accept lookup configuration.' });
    }
  }
}

export const adminManagedDmlFieldRuleCreateSchema = z.object(managedDmlFieldRuleFields).strict()
  .superRefine(validateManagedDmlFieldRule);
export const adminManagedDmlFieldRuleUpdateSchema = z.object({
  ...managedDmlFieldRuleFields,
  rowVersion: rowVersionSchema,
}).strict().superRefine(validateManagedDmlFieldRule);

// This is intentionally the same bounded set enforced by the audited P4 metadata context Tool.
export const ADMIN_DIAGNOSTIC_METADATA_TYPES = [
  'CustomObject',
  'CustomField',
  'ValidationRule',
  'Flow',
  'ApexClass',
  'ApexTrigger',
  'Layout',
  'FlexiPage',
] as const;

export const adminDiagnosticMetadataTypeSchema = z.enum(ADMIN_DIAGNOSTIC_METADATA_TYPES);
export const adminDiagnosticMetadataFullNameSchema = z.string().trim().min(1).max(255)
  .regex(/^[A-Za-z0-9_][A-Za-z0-9_. -]*$/u, 'contains characters outside the supported Metadata API full-name set')
  .refine((value) => !value.includes('..'), 'must not contain a path traversal sequence')
  .refine((value) => !/[\\/]/u.test(value), 'must not contain a filesystem separator');

export const adminDiagnosticConfigUpdateSchema = z.object({
  salesforceUsername: salesforceUsernameSchema,
  enabled: z.boolean(),
  testMetadataType: adminDiagnosticMetadataTypeSchema.nullable(),
  testMetadataFullName: adminDiagnosticMetadataFullNameSchema.nullable(),
  rowVersion: rowVersionSchema.nullable().optional(),
}).strict().superRefine((value, context) => {
  if (Boolean(value.testMetadataType) !== Boolean(value.testMetadataFullName)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['testMetadataType'],
      message: 'Metadata type and fullName must both be supplied or both be null.',
    });
  }
});

export const adminAuditQuerySchema = z.object({
  occurredFrom: z.string().datetime({ offset: true }).optional(),
  occurredTo: z.string().datetime({ offset: true }).optional(),
  auditId: z.union([idSchema, z.string().uuid()]).optional(),
  correlationId: z.string().trim().min(1).max(128).optional(),
  /** ADR-0034: the Admin actor is only meaningful for `channel = 'ADMIN'` rows. */
  actorAdmin: z.string().trim().min(1).max(128).optional(),
  platformUserId: platformUserIdSchema.optional(),
  salesforceUsername: salesforceUsernameSchema.optional(),
  toolName: toolNameSchema.optional(),
  result: z.enum(['PASS', 'ERROR', 'BLOCKED']).optional(),
  outcome: z.enum(['SUCCESS', 'FAILED', 'DENIED', 'UNKNOWN']).optional(),
  errorCode: z.string().trim().min(1).max(128).regex(/^[A-Z0-9_]+$/u).optional(),
  objectApiName: objectApiNameSchema.optional(),
  recordId: z.string().trim().min(1).max(128).optional(),
  auditKind: auditKindSchema.optional(),
  auditIntegrityStatus: auditIntegrityStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}).strict().superRefine((value, context) => {
  if (value.occurredFrom && value.occurredTo && Date.parse(value.occurredFrom) > Date.parse(value.occurredTo)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['occurredTo'], message: 'must not precede occurredFrom' });
  }
});

export const adminRuntimeSettingKeySchema = z.enum(['auditRetentionDays', 'adminDefaultPageSize', 'dynamicFormsObjectPolicies', 'integrationDefaultSalesforceAppDeveloperName']);
export const adminRuntimeSettingUpdateSchemas = Object.freeze({
  dynamicFormsObjectPolicies: z.object({
    value: dynamicFormsObjectPoliciesSchema,
    rowVersion: rowVersionSchema.nullable().optional(),
  }).strict(),
  integrationDefaultSalesforceAppDeveloperName: z.object({
    value: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,254}$/u).nullable(),
    rowVersion: rowVersionSchema.nullable().optional(),
  }).strict(),
  auditRetentionDays: z.object({
    value: z.number().int().min(1).max(3650),
    rowVersion: rowVersionSchema.nullable().optional(),
  }).strict(),
  adminDefaultPageSize: z.object({
    value: z.number().int().min(10).max(100),
    rowVersion: rowVersionSchema.nullable().optional(),
  }).strict(),
});

export type AdminLoginInput = z.infer<typeof adminLoginInputSchema>;
export type AdminIdentityRouteCreateInput = z.infer<typeof adminIdentityRouteCreateSchema>;
export type AdminIdentityRouteUpdateInput = z.infer<typeof adminIdentityRouteUpdateSchema>;
export type AdminToolControlUpdateInput = z.infer<typeof adminToolControlUpdateSchema>;
export type AdminDmlPolicyCreateInput = z.infer<typeof adminDmlPolicyCreateSchema>;
export type AdminDmlPolicyUpdateInput = z.infer<typeof adminDmlPolicyUpdateSchema>;
export type AdminManagedDmlFieldRuleCreateInput = z.infer<typeof adminManagedDmlFieldRuleCreateSchema>;
export type AdminManagedDmlFieldRuleUpdateInput = z.infer<typeof adminManagedDmlFieldRuleUpdateSchema>;
export type AdminDiagnosticConfigUpdateInput = z.infer<typeof adminDiagnosticConfigUpdateSchema>;
export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>;

export type AdminApiErrorDto = Readonly<{
  error: Readonly<{ code: string; message: string; issues?: readonly Readonly<{ path: string; message: string }>[] }>;
  correlationId: string;
}>;

export type AdminSessionDto = Readonly<{
  username: string;
  csrfToken: string;
  expiresAt: number;
  /**
   * ADR-0034: the Console modules this session may use, resolved from the live account table
   * on every request. The Admin Web filters its navigation with this list; the Admin API
   * enforces it independently, so a forged or truncated list only breaks the caller's own UI.
   */
  modules: readonly AdminModuleId[];
}>;

export type RouteVerificationDto = Readonly<{
  status: 'PASS' | 'FAIL';
  identityMatched: boolean;
  salesforceUsername: string | null;
  durationMs: number;
  error: Readonly<{ code: string; message: string }> | null;
  correlationId: string;
}>;

export type AdminIdentityCredentialSummaryDto = Readonly<{
  id: string;
  status: 'ACTIVE' | 'REVOKED';
  tokenLast4: string;
  generatedAt: string;
  lastUsedAt: string | null;
  rowVersion: string;
}>;

export type AdminIdentityRouteDto = IdentityRouteRecord & Readonly<{
  credential: AdminIdentityCredentialSummaryDto | null;
}>;

export type AdminIdentityRouteBatchRow = Readonly<{
  index: number;
  platformUserId: string;
  salesforceUsername: string;
  ok: boolean;
  route?: IdentityRouteRecord;
  credential?: AdminIdentityCredentialSummaryDto;
  error?: Readonly<{ code: string; message: string }>;
}>;

export type AdminIdentityRouteBatchCreateResponse = Readonly<{
  committed: boolean;
  createdCount: number;
  rows: readonly AdminIdentityRouteBatchRow[];
}>;

export type AdminIdentityRouteBatchVerifyRow = Readonly<{
  index: number;
  id: string;
  ok: boolean;
  verification?: RouteVerificationDto;
  error?: Readonly<{ code: string; message: string }>;
}>;

export type AdminIdentityRouteBatchVerifyResponse = Readonly<{
  rows: readonly AdminIdentityRouteBatchVerifyRow[];
}>;

export type McpPublicEndpointDto = Readonly<{
  url: string | null;
  source: 'CONFIGURED' | 'LOOPBACK_FALLBACK' | 'UNAVAILABLE';
  warning: string | null;
}>;

export type AdminIdentityCredentialResponse = Readonly<{
  route: IdentityRouteRecord;
  credential: Readonly<{
    id: string;
    status: 'ACTIVE';
    token: string;
    authorization: string;
    tokenLast4: string;
    generatedAt: string;
    lastUsedAt: string | null;
    rowVersion: string;
    workBuddyJson: string | null;
  }> | null;
  mcpEndpoint: McpPublicEndpointDto;
}>;

export type AdminToolRecordDto = Readonly<{
  toolName: string;
  /**
   * `DIAGNOSTIC_WRITE` is the classification `set_trace_flag` carries: a write confined to Setup-layer
   * diagnostic configuration (`TraceFlag`, `DebugLevel`), which is neither a business-record write
   * (`MUTATION`) nor a change to who may do what (`ADMIN`). See ADR-0030 §1.
   */
  classification: 'READ' | 'METADATA_READ' | 'MUTATION' | 'ADMIN' | 'LOCAL_DEV' | 'DIAGNOSTIC_WRITE' | 'UNKNOWN';
  executionRole: 'USER' | 'DIAGNOSTIC';
  remoteCompatible: boolean;
  releaseState: 'GA' | 'NON_GA' | 'UNKNOWN';
  enabled: boolean;
  rowVersion: string | null;
  remark: string | null;
  dependencies: readonly string[];
  status: 'AVAILABLE' | 'DISABLED' | 'UNSUPPORTED' | 'REVIEW_REQUIRED' | 'UNKNOWN';
  enableAllowed: boolean;
  disabledReason: string | null;
}>;

export type DiagnosticVerificationDto = Readonly<{
  config: DiagnosticConfigRecord;
  verification: Readonly<{
    status: 'PASS' | 'FAIL' | 'NOT_TESTED';
    identityMatched: boolean;
    salesforceUsername: string;
    apiVersion: string | null;
    durationMs: number;
    tooling: Readonly<{ totalSize: number; returnedRecords: number; truncated: boolean }> | null;
    metadata: Readonly<{
      status: 'PASS' | 'NOT_TESTED';
      metadataType: string | null;
      fullName: string | null;
      totalFiles: number;
      returnedFiles: number;
      returnedBytes: number;
      truncated: boolean;
    }> | null;
    cleanup: Readonly<{ created: number; cleaned: number; active: number; pass: boolean }> | null;
    error: Readonly<{ code: string; message: string }> | null;
  }>;
}>;

export type DiagnosticPageDto = Readonly<{
  config: DiagnosticConfigRecord | null;
  configured: Readonly<{
    connectedApp: boolean;
    jwtPrivateKey: boolean;
  }>;
}>;

export type ProviderVersionDto = Readonly<{ name: string; version: string }>;

export type DashboardDto = Readonly<{
  runtimeHealth: 'UP' | 'DOWN' | 'UNKNOWN';
  databaseHealth: 'UP' | 'DOWN';
  upstreamDrift: 'PASS' | 'UPSTREAM_REVIEW_REQUIRED';
  routeCount: number;
  enabledToolCount: number;
  dmlPolicyObjectCount: number;
  diagnostic: DiagnosticConfigRecord | null;
  calls24h: Readonly<{ total: number; pass: number; blocked: number; error: number; unknown: number }>;
  latestErrors: readonly AuditRecord[];
  providerVersions: readonly ProviderVersionDto[];
}>;

export type SystemStatusDto = Readonly<{
  adminVersion: string;
  mcpServerVersion: string;
  salesforceApiVersion: string;
  providerVersions: readonly ProviderVersionDto[];
  upstreamDrift: Readonly<{ status: 'PASS' | 'UPSTREAM_REVIEW_REQUIRED'; count: number }>;
  database: Readonly<{ status: 'UP' | 'DOWN'; version: string | null; schemaVersions: readonly string[] }>;
  runtimeMode: 'env' | 'mysql';
  salesforceInstanceHost: string | null;
  configured: Readonly<{
    connectedApp: boolean;
    jwtPrivateKey: boolean;
    mcpClientToken: boolean;
    wecomChannelEnabled?: boolean;
    wecomChannelCredentialConfigured?: boolean;
    identityCredentialEncryptionKey: boolean;
  }>;
  diagnostic: DiagnosticConfigRecord | null;
  mcpHealth: 'UP' | 'DOWN' | 'UNKNOWN';
  auditPersistence: Readonly<{ status: 'UP' | 'DEGRADED'; failureCount: number }>;
  mcpEndpoint: string;
  phases: Readonly<Record<'P0' | 'P1' | 'P2' | 'P3' | 'P4' | 'P5', string>>;
  readOnlyRuntimeSettings: Readonly<Record<string, string | number | boolean | readonly string[] | null>>;
  /**
   * P6-ID-01 HOTFIX01 runtime fingerprint: which Admin build phase produced this response.
   * Lets a mixed-version deployment (P6 Admin Web calling a P5 Admin API) be diagnosed
   * immediately from /system/status instead of via 404-style errors.
   */
  buildPhase: string;
  /** P6-ID-01 HOTFIX01 capability markers advertised by this Admin API build. */
  capabilities: readonly string[];
}>;

export type AdminRoutesResponse = TotalPage<AdminIdentityRouteDto>;
/**
 * DSH-02 registers.
 *
 * Business units are an unpaginated vocabulary: an operator picks from the whole list, and a
 * paginated dropdown would hide units behind a "next page" the form cannot reach. Platform users
 * are paginated because the registry grows to everyone.
 */
export type AdminBusinessUnitsResponse = Readonly<{ items: readonly BusinessUnitRecord[] }>;
export type AdminPlatformUsersResponse = TotalPage<PlatformUserRecord>;
export type AdminToolsResponse = Readonly<{
  items: readonly AdminToolRecordDto[];
  controlsTruncated: boolean;
}>;
export type AdminDmlPoliciesResponse = Page<DmlPolicyRecord>;
export type AdminManagedDmlFieldRulesResponse = Page<ManagedDmlFieldRuleRecord>;
export type AdminAuditsResponse = Page<AuditRecord>;
export type AdminAuditTraceSummaryDto = Readonly<{
  eventCount: number;
  apiCount: number;
  soqlCount: number;
  dmlCount: number;
  errorCount: number;
  payloadCount: number;
  detailsTruncated: boolean;
}>;
export type AdminAuditTraceFirstFailureDto = Readonly<{
  source: 'AUDIT_CALL' | 'AUDIT_EVENT' | 'SALESFORCE_API';
  sequence: number | null;
  title: string;
  status: string;
  errorCode: string | null;
  message: string | null;
  eventId: string | null;
  salesforceApiCallId: string | null;
}>;
export type AdminAuditTraceDto = Readonly<{
  audit: AuditRecord;
  summary: AdminAuditTraceSummaryDto;
  firstFailure: AdminAuditTraceFirstFailureDto | null;
  events: readonly AuditEventRecord[];
  salesforceApiCalls: readonly SalesforceApiCallRecord[];
  payloadMetadata: readonly AuditPayloadEvidenceSummaryRecord[];
}>;
export type AdminRuntimeSettingsResponse = readonly RuntimeSettingRecord[];

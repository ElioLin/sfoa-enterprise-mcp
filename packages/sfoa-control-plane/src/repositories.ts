import type {
  AttachmentStagingRecord,
  AuditEventCategory,
  AuditEventRecord,
  AuditEventStatus,
  AuditIntegrityStatus,
  AuditKind,
  AuditPayloadEvidenceRecord,
  AuditPayloadEvidenceSummaryRecord,
  AuditPayloadType,
  AuditRecord,
  AuditResult,
  AuditOutcome,
  AuditedHttpMethod,
  BusinessUnitRecord,
  DiagnosticConfigRecord,
  DiagnosticVerificationStatus,
  DmlPolicyRecord,
  DshScenarioAttachmentMeta,
  DshScenarioFileContentRecord,
  DshScenarioFileMetaRecord,
  DshScenarioScopeMode,
  DshScenarioStatus,
  DshStandardScenarioRecord,
  IdentityCredentialRecord,
  IdentityRouteRecord,
  ManagedDmlFieldRuleRecord,
  ManagedDmlFieldStrategy,
  Page,
  PlatformUserRecord,
  PlatformUserSource,
  RuntimeSettingKey,
  RuntimeSettingRecord,
  SalesforceApiCallRecord,
  SalesforceApiCategory,
  SalesforceApiResult,
  SalesforceApiTransportKind,
  SalesforceApiVisibility,
  ToolControlRecord,
  TotalPage,
} from './contracts.js';

export type ListOptions = Readonly<{ limit: number; offset: number }>;
export type IdentityRouteListOptions = ListOptions & Readonly<{ keyword?: string }>;

export type IdentityRouteCreateInput = Readonly<{
  platformUserId: string;
  userName: string;
  salesforceUsername: string;
  enabled: boolean;
  /**
   * DSH-01 privilege grant. Optional on create so every existing caller (batch import, scripts)
   * keeps compiling and produces a route without the capability — an omitted grant is never an
   * implied grant. `IdentityRouteUpdateInput` makes it required, so an update can never drop the
   * flag by accident.
   */
  canManageDshScenarios?: boolean;
  remark: string | null;
}>;
export type IdentityRouteUpdateInput = IdentityRouteCreateInput
  & Readonly<{ canManageDshScenarios: boolean; rowVersion: string }>;

export interface IdentityRouteRepository {
  list(options: IdentityRouteListOptions): Promise<TotalPage<IdentityRouteRecord>>;
  countActive(): Promise<number>;
  getById(id: string): Promise<IdentityRouteRecord | undefined>;
  getByPlatformUserId(platformUserId: string): Promise<IdentityRouteRecord | undefined>;
  findActiveByPlatformUserId(platformUserId: string): Promise<IdentityRouteRecord | undefined>;
  listActiveSalesforceUsernames(): Promise<readonly string[]>;
  create(input: IdentityRouteCreateInput): Promise<IdentityRouteRecord>;
  update(id: string, input: IdentityRouteUpdateInput): Promise<IdentityRouteRecord>;
  disable(id: string, rowVersion: string): Promise<IdentityRouteRecord>;
  delete(id: string, rowVersion: string): Promise<void>;
}

export type IdentityCredentialCreateInput = Readonly<{
  identityRouteId: string;
  credentialType: 'USER_BOUND';
  tokenHash: string;
  tokenCiphertext: string;
  tokenLast4: string;
  generatedAt: Date;
}>;

export interface IdentityCredentialRepository {
  getById(id: string): Promise<IdentityCredentialRecord | undefined>;
  getByTokenHash(tokenHash: string): Promise<IdentityCredentialRecord | undefined>;
  getActiveByRouteId(identityRouteId: string): Promise<IdentityCredentialRecord | undefined>;
  listActiveByRouteIds(identityRouteIds: readonly string[]): Promise<readonly IdentityCredentialRecord[]>;
  listByRouteId(identityRouteId: string): Promise<readonly IdentityCredentialRecord[]>;
  create(input: IdentityCredentialCreateInput): Promise<IdentityCredentialRecord>;
  revoke(id: string, rowVersion: string, revokedAt: Date): Promise<IdentityCredentialRecord>;
  markLastUsed(id: string, usedAt: Date): Promise<void>;
  deleteByRouteId(identityRouteId: string): Promise<void>;
}

export type ToolControlWriteInput = Readonly<{
  enabled: boolean;
  remark: string | null;
  rowVersion?: string;
}>;

export interface ToolControlRepository {
  list(options: ListOptions): Promise<Page<ToolControlRecord>>;
  countEnabled(): Promise<number>;
  getByName(toolName: string): Promise<ToolControlRecord | undefined>;
  listEnabledNames(): Promise<readonly string[]>;
  createIfAbsent(toolName: string, enabled: boolean, remark: string | null): Promise<ToolControlRecord>;
  update(toolName: string, input: ToolControlWriteInput): Promise<ToolControlRecord>;
}

export type DmlPolicyCreateInput = Readonly<{
  objectApiName: string;
  allowCreate: boolean;
  allowUpdate: boolean;
  attachmentEnabled: boolean;
  enabled: boolean;
  remark: string | null;
}>;
export type DmlPolicyUpdateInput = DmlPolicyCreateInput & Readonly<{ rowVersion: string }>;

export interface DmlPolicyRepository {
  list(options: ListOptions): Promise<Page<DmlPolicyRecord>>;
  countEnabled(): Promise<number>;
  getById(id: string): Promise<DmlPolicyRecord | undefined>;
  getByObjectApiName(objectApiName: string): Promise<DmlPolicyRecord | undefined>;
  listEnabled(): Promise<readonly DmlPolicyRecord[]>;
  create(input: DmlPolicyCreateInput): Promise<DmlPolicyRecord>;
  update(id: string, input: DmlPolicyUpdateInput): Promise<DmlPolicyRecord>;
  disable(id: string, rowVersion: string): Promise<DmlPolicyRecord>;
}

export type AttachmentStagingCreateInput = Readonly<{
  attachmentRef: string;
  platformUserId: string;
  sourceChannel: string;
  runId: string | null;
  fileName: string;
  mimeType: string | null;
  byteSize: number;
  contentSha256: string;
  stagedPath: string;
  createdAt: Date;
  expiresAt: Date;
}>;

/**
 * Storage for the SFOA Attachment Ingress staging rows.
 *
 * The repository is deliberately narrow: the ingress only ever mints, reads by ref,
 * transitions state, and reaps. There is no search-by-filename or list-by-owner API,
 * so a caller cannot enumerate another user's staged files even if it reaches here.
 */
export interface AttachmentStagingRepository {
  create(input: AttachmentStagingCreateInput): Promise<AttachmentStagingRecord>;
  getByRef(attachmentRef: string): Promise<AttachmentStagingRecord | undefined>;
  /** Atomic owner/state/expiry check immediately before publishing; exactly one caller wins. */
  claimUpload(id: string, platformUserId: string, now: Date): Promise<boolean>;
  /** Only for a claimed file whose POST has demonstrably not been dispatched. */
  releaseUpload(id: string): Promise<void>;
  markConsumed(id: string, consumedAt: Date): Promise<void>;
  markFailed(id: string, failureCode: string, retryable?: boolean): Promise<boolean>;
  markOutcomeUnknown(id: string): Promise<void>;
  /** Disable reuse before unlinking. A live upload may only be reaped after its original TTL. */
  markExpired(id: string, now: Date): Promise<boolean>;
  markBytesRemoved(id: string, now: Date): Promise<void>;
  /** Retained bytes past `expiresAt`, including failed/unknown attempts. Bounded by `limit`. */
  listExpired(now: Date, limit: number): Promise<readonly AttachmentStagingRecord[]>;
  /** Staged rows for one owner, oldest first — used to bound a single owner's footprint. */
  listStagedByOwner(platformUserId: string): Promise<readonly AttachmentStagingRecord[]>;
  deleteById(id: string): Promise<void>;
}

export type ManagedDmlFieldRuleCreateInput = Readonly<{
  dmlPolicyId: string;
  targetFieldApiName: string;
  strategy: ManagedDmlFieldStrategy;
  applyOnCreate: boolean;
  applyOnUpdate: boolean;
  lookupObjectApiName: string | null;
  lookupMatchFieldApiName: string | null;
  enabled: boolean;
  remark: string | null;
}>;
export type ManagedDmlFieldRuleUpdateInput = Omit<ManagedDmlFieldRuleCreateInput, 'dmlPolicyId'>
  & Readonly<{ rowVersion: string }>;

export interface ManagedDmlFieldRuleRepository {
  listByDmlPolicyId(dmlPolicyId: string, options: ListOptions): Promise<Page<ManagedDmlFieldRuleRecord>>;
  getById(id: string): Promise<ManagedDmlFieldRuleRecord | undefined>;
  listEnabledByDmlPolicyIds(dmlPolicyIds: readonly string[]): Promise<readonly ManagedDmlFieldRuleRecord[]>;
  create(input: ManagedDmlFieldRuleCreateInput): Promise<ManagedDmlFieldRuleRecord>;
  update(id: string, input: ManagedDmlFieldRuleUpdateInput): Promise<ManagedDmlFieldRuleRecord>;
  disable(id: string, rowVersion: string): Promise<ManagedDmlFieldRuleRecord>;
  delete(id: string, rowVersion: string): Promise<void>;
}

export type DiagnosticConfigWriteInput = Readonly<{
  salesforceUsername: string;
  enabled: boolean;
  testMetadataType: string | null;
  testMetadataFullName: string | null;
  rowVersion?: string;
}>;

export interface DiagnosticConfigRepository {
  get(): Promise<DiagnosticConfigRecord | undefined>;
  upsert(input: DiagnosticConfigWriteInput): Promise<DiagnosticConfigRecord>;
  recordVerification(input: Readonly<{
    rowVersion: string;
    status: DiagnosticVerificationStatus;
    errorCode: string | null;
    errorMessageSafe: string | null;
  }>): Promise<DiagnosticConfigRecord>;
}

export interface RuntimeSettingRepository {
  list(): Promise<readonly RuntimeSettingRecord[]>;
  get(key: RuntimeSettingKey): Promise<RuntimeSettingRecord | undefined>;
  upsert(key: RuntimeSettingKey, value: unknown, rowVersion?: string): Promise<RuntimeSettingRecord>;
}

export type AuditWrite = Readonly<{
  occurredAt: Date;
  publicAuditId?: string;
  auditKind?: AuditKind;
  startedAt?: Date;
  completedAt?: Date;
  correlationId: string;
  channel: 'MCP' | 'ADMIN';
  clientId?: string;
  actorAdmin?: string;
  platformUserId?: string;
  salesforceUsername?: string;
  executionRole?: 'USER' | 'DIAGNOSTIC';
  identitySource?: 'INTERNAL_SERVICE_HEADER' | 'USER_BOUND_TOKEN' | 'BUNTU_TOKEN' | 'WECOM_HEADER';
  identityCredentialId?: string;
  toolName?: string;
  operation?: string;
  objectApiName?: string;
  recordId?: string;
  result: AuditResult;
  outcome?: 'SUCCESS' | 'FAILED' | 'DENIED' | 'UNKNOWN';
  errorCode?: string;
  errorMessageSafe?: string;
  auditIntegrityStatus?: AuditIntegrityStatus;
  durationMs?: number;
  requestSummary?: unknown;
  responseSummary?: unknown;
  /** 显式 opt-in 的 Buntu 原始 Token；仅允许 BUNTU_TOKEN_VALIDATE durable audit 使用。 */
  buntuRawTokenEvidence?: string;
}>;

export type AuditFilter = Readonly<{
  occurredFrom?: Date;
  occurredTo?: Date;
  auditId?: string;
  correlationId?: string;
  /** ADR-0034: `channel = 'ADMIN'` rows only; never set by any MCP-side read path. */
  actorAdmin?: string;
  platformUserId?: string;
  salesforceUsername?: string;
  toolName?: string;
  result?: AuditResult;
  outcome?: AuditOutcome;
  errorCode?: string;
  objectApiName?: string;
  recordId?: string;
  auditKind?: AuditKind;
  auditIntegrityStatus?: AuditIntegrityStatus;
  limit: number;
  offset: number;
}>;

export interface AuditRepository {
  append(event: AuditWrite): Promise<AuditRecord>;
  getById(id: string): Promise<AuditRecord | undefined>;
  search(filter: AuditFilter): Promise<Page<AuditRecord>>;
  countSince(since: Date): Promise<Readonly<{ total: number; pass: number; blocked: number; error: number; unknown: number }>>;
}

export type AuditCallCreateInput = Omit<AuditWrite, 'auditKind' | 'channel' | 'toolName'> & Readonly<{
  toolName: string;
}>;

export type AuditEventCreateInput = Readonly<{
  auditId: string;
  sequence: number;
  parentEventId?: string;
  eventCategory: AuditEventCategory;
  eventType: string;
  eventName: string;
  startedAt: Date;
  completedAt?: Date;
  durationMs?: number;
  status: AuditEventStatus;
  errorCode?: string;
  safeSummary?: unknown;
}>;

export type SalesforceApiCallCreateInput = Readonly<{
  publicApiCallId?: string;
  auditId: string;
  auditEventId?: string;
  sequence: number;
  salesforceUsername?: string;
  transportKind: SalesforceApiTransportKind;
  visibility: SalesforceApiVisibility;
  apiCategory: SalesforceApiCategory;
  httpMethod?: AuditedHttpMethod;
  endpoint?: string;
  requestUrl?: string;
  host?: string;
  endpointPath?: string;
  operationName?: string;
  apiVersion?: string;
  purpose: string;
  startedAt: Date;
  completedAt?: Date;
  durationMs?: number;
  httpStatus?: number;
  result: SalesforceApiResult;
  salesforceErrorCode?: string;
  salesforceErrorMessageSafe?: string;
  requestSizeBytes?: number;
  responseSizeBytes?: number;
  contentType?: string;
  queryType?: string;
  soqlStatementSafe?: string;
  totalSize?: number;
  returnedRecords?: number;
  done?: boolean;
  hasNextRecords?: boolean;
  dmlOperation?: 'CREATE' | 'UPDATE';
  objectApiName?: string;
  recordId?: string;
  requestedFields?: unknown;
  managedFields?: unknown;
  submittedFields?: unknown;
}>;

export type AuditPayloadEvidenceCreateInput = Readonly<{
  auditId: string;
  salesforceApiCallId?: string;
  auditEventId?: string;
  payloadType: AuditPayloadType;
  contentType: string;
  originalSizeBytes?: number | null;
  truncated?: boolean;
  contentSha256?: string;
  safePayload?: unknown;
}>;

/**
 * P7 明细能力与兼容 AuditRepository 分离，避免旧 Runtime Logger 为新增能力实现无意义 mock。
 * 生产 MySQL repository 同时实现两个接口，但旧配置事务仍只依赖 AuditRepository。
 */
export interface AuditTraceRepository {
  createCall(input: AuditCallCreateInput): Promise<AuditRecord>;
  getByPublicAuditId(publicAuditId: string): Promise<AuditRecord | undefined>;
  createEvent(input: AuditEventCreateInput): Promise<AuditEventRecord>;
  listEvents(auditId: string, options: ListOptions): Promise<Page<AuditEventRecord>>;
  createSalesforceApiCall(input: SalesforceApiCallCreateInput): Promise<SalesforceApiCallRecord>;
  listSalesforceApiCalls(auditId: string, options: ListOptions): Promise<Page<SalesforceApiCallRecord>>;
  createPayloadEvidence(input: AuditPayloadEvidenceCreateInput): Promise<AuditPayloadEvidenceRecord>;
  listPayloadEvidenceMetadata(auditId: string, options: ListOptions): Promise<Page<AuditPayloadEvidenceSummaryRecord>>;
  listPayloadEvidence(auditId: string, options: ListOptions): Promise<Page<AuditPayloadEvidenceRecord>>;
  getPayloadEvidenceById(id: string): Promise<AuditPayloadEvidenceRecord | undefined>;
}

/**
 * A scenario's visibility scope as a write unit (DSH-02).
 *
 * The three fields always travel together because they are one decision: `ALL` with grants is a
 * contradictory state the service normalises away before it reaches storage, and a `RESTRICTED`
 * scope with no grant is unreachable and rejected at the contract layer.
 */
export type DshScenarioScopeInput = Readonly<{
  scopeMode: DshScenarioScopeMode;
  businessUnitApis: readonly string[];
  allowedPlatformUserIds: readonly string[];
}>;

/**
 * The caller-side facts a list query needs to decide visibility.
 *
 * Absent from a `listVisible` call means "do not filter" — that is the Admin Console and the
 * capability-holder view, and it is why the parameter is optional rather than defaulted: a bug that
 * forgets to pass it must be visible in code review instead of silently granting everything.
 */
export type DshScenarioVisibilityFilter = Readonly<{
  /** The caller's own business unit; `null` when unregistered or registered but unclassified. */
  businessUnitApi: string | null;
  /**
   * The caller's platform user id, matched only against the explicit allow-list. `null` for an
   * unauthenticated caller: `{ businessUnitApi: null, platformUserId: null }` is the documented
   * "show me only the always-visible scenarios" filter, not "show me everything".
   */
  platformUserId: string | null;
}>;

export type DshScenarioCreateInput = Readonly<{
  scenarioId: string;
  title: string;
  category: string;
  description: string;
  /** Resolved by the service; always the same value the payload carries. */
  businessSystem: string;
  /** Resolved by the service; `ALL` when the request names no scope. */
  scope: DshScenarioScopeInput;
  /** Server-computed; a client-supplied version never reaches this input. */
  version: string;
  /** Server-computed; a client-supplied revision never reaches this input. */
  revision: number;
  scenarioPayload: unknown;
  presetAttachments: readonly DshScenarioAttachmentMeta[];
  status: DshScenarioStatus;
  createdByPlatformUid: string;
  createdByCrmUser: string | null;
  updatedByPlatformUid: string;
}>;

export type DshScenarioUpdatePatch = Readonly<{
  title: string;
  category: string;
  description: string;
  businessSystem: string;
  /** Fully resolved by the service: an omitted scope in the request means "keep the current one". */
  scope: DshScenarioScopeInput;
  version: string;
  revision: number;
  scenarioPayload: unknown;
  presetAttachments: readonly DshScenarioAttachmentMeta[];
  status: DshScenarioStatus;
  updatedByPlatformUid: string;
}>;

export type DshScenarioFileInsert = Readonly<{
  attachmentId: string;
  scenarioId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  content: Buffer;
}>;

/**
 * DSH standard-scenario storage (DSH-01).
 *
 * The repository is deliberately unaware of version arithmetic, permission and attachment policy:
 * those are decided once in `DshScenarioService` and arrive here as an explicit `version` /
 * `revision`. That keeps the one rule the plugin depends on — "every edit bumps both" — in a
 * single unit-testable place instead of being re-implemented as SQL in several statements.
 *
 * `getByIdForUpdate` exists so the service can read, compute and write a revision under a row
 * lock inside one store transaction; two concurrent editors therefore produce 1.0.1 and 1.0.2,
 * never two rows claiming 1.0.1.
 */
export interface DshScenarioRepository {
  /**
   * Non-deleted scenarios. `includeArchived` mirrors the Admin view; the plugin only sees
   * PUBLISHED. `businessSystem` is an exact, case-insensitive filter — one workspace at a time.
   *
   * `visibility` is the DSH-02 scope filter. When supplied, a scenario is returned only if it is
   * `ALL`, or its business units contain the caller's, or the caller is on its allow-list. The
   * filtering happens in SQL so a restricted scenario is never materialised into a response that
   * has to post-filter it.
   */
  listVisible(
    includeArchived: boolean,
    businessSystem?: string,
    visibility?: DshScenarioVisibilityFilter,
  ): Promise<readonly DshStandardScenarioRecord[]>;
  /** Tombstones for the plugin's local cleanup. Deliberately unfiltered — see the API doc's known limits. */
  listDeletedIds(): Promise<readonly string[]>;
  getById(scenarioId: string): Promise<DshStandardScenarioRecord | undefined>;
  /** Row-locked read; callers must already be inside the store transaction. */
  getByIdForUpdate(scenarioId: string): Promise<DshStandardScenarioRecord | undefined>;
  insert(input: DshScenarioCreateInput): Promise<DshStandardScenarioRecord>;
  update(scenarioId: string, patch: DshScenarioUpdatePatch): Promise<DshStandardScenarioRecord>;
  /** Every scenario's grants in one query, for the Admin list header counts. */
  listScopes(scenarioIds?: readonly string[]): Promise<ReadonlyMap<string, DshScenarioScopeInput>>;
  listFiles(scenarioId: string): Promise<readonly DshScenarioFileMetaRecord[]>;
  getFile(scenarioId: string, attachmentId: string): Promise<DshScenarioFileContentRecord | undefined>;
  insertFile(input: DshScenarioFileInsert): Promise<DshScenarioFileMetaRecord>;
  deleteFile(scenarioId: string, attachmentId: string): Promise<boolean>;
  deleteFilesForScenario(scenarioId: string): Promise<number>;
}

export type BusinessUnitCreateInput = Readonly<{
  businessUnitApi: string;
  label: string;
  enabled: boolean;
  remark: string | null;
}>;

export type BusinessUnitUpdateInput = Readonly<{
  label: string;
  enabled: boolean;
  remark: string | null;
  rowVersion: string;
}>;

/**
 * Business units are master data (DSH-02).
 *
 * `delete` is intentionally a physical delete guarded by `countReferences`: the operator is told
 * which scenarios and users still point at the unit instead of the row being silently disabled,
 * because a disabled unit still resolves for the scenarios already granted to it.
 */
export interface BusinessUnitRepository {
  list(includeDisabled: boolean): Promise<readonly BusinessUnitRecord[]>;
  getByApi(businessUnitApi: string): Promise<BusinessUnitRecord | undefined>;
  /** Existence check for a scope write: every granted API must resolve, or the grant is rejected. */
  findExistingApis(businessUnitApis: readonly string[]): Promise<readonly string[]>;
  create(input: BusinessUnitCreateInput): Promise<BusinessUnitRecord>;
  update(businessUnitApi: string, input: BusinessUnitUpdateInput): Promise<BusinessUnitRecord>;
  delete(businessUnitApi: string, rowVersion: string): Promise<void>;
  countScenarioReferences(businessUnitApi: string): Promise<number>;
  countUserReferences(businessUnitApi: string): Promise<number>;
}

export type PlatformUserListOptions = ListOptions & Readonly<{
  keyword?: string;
  businessUnitApi?: string;
  /**
   * Restrict the page to profiles that are registered but not yet classified
   * (`business_unit_api IS NULL`).
   *
   * This is how an operator finds the queues self-registration creates. It is a distinct flag
   * rather than an empty `businessUnitApi` because "no value" and "the value NULL" are different
   * questions and an empty code is not a business unit.
   */
  unclassified?: boolean;
  includeDisabled?: boolean;
}>;

export type PlatformUserCreateInput = Readonly<{
  platformUserId: string;
  userName: string;
  businessUnitApi: string | null;
  enabled: boolean;
  source: PlatformUserSource;
  remark: string | null;
}>;

export type PlatformUserUpdateInput = Readonly<{
  userName: string;
  businessUnitApi: string | null;
  enabled: boolean;
  remark: string | null;
  rowVersion: string;
}>;

/**
 * The platform-user registry (DSH-02).
 *
 * This is the only place a person's business unit is stored. `getByPlatformUserId` is on the DSH
 * request path (one row per request), so it must stay a single indexed lookup and must not join the
 * identity route: a non-Salesforce user has no route row at all.
 */
export interface PlatformUserRepository {
  list(options: PlatformUserListOptions): Promise<TotalPage<PlatformUserRecord>>;
  getByPlatformUserId(platformUserId: string): Promise<PlatformUserRecord | undefined>;
  create(input: PlatformUserCreateInput): Promise<PlatformUserRecord>;
  update(platformUserId: string, input: PlatformUserUpdateInput): Promise<PlatformUserRecord>;
  delete(platformUserId: string, rowVersion: string): Promise<void>;
}

export type ControlPlaneRepositories = Readonly<{
  identityRoutes: IdentityRouteRepository;
  identityCredentials: IdentityCredentialRepository;
  tools: ToolControlRepository;
  dmlPolicies: DmlPolicyRepository;
  attachmentStaging: AttachmentStagingRepository;
  managedDmlFieldRules: ManagedDmlFieldRuleRepository;
  diagnostic: DiagnosticConfigRepository;
  runtimeSettings: RuntimeSettingRepository;
  audits: AuditRepository;
  dshScenarios: DshScenarioRepository;
  businessUnits: BusinessUnitRepository;
  platformUsers: PlatformUserRepository;
}>;

export type ControlPlaneRepositoriesWithAuditTrace = ControlPlaneRepositories & Readonly<{
  auditTraces: AuditTraceRepository;
}>;

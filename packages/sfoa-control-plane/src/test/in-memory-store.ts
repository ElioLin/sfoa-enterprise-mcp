import { randomUUID } from 'node:crypto';
import {
  ControlPlaneError,
  encodeBoundedAuditPayload,
  type AttachmentStagingRecord,
  type AuditEventRecord,
  type AuditPayloadEvidenceRecord,
  type AuditPayloadEvidenceSummaryRecord,
  type AuditRecord,
  type BusinessUnitRecord,
  type DiagnosticConfigRecord,
  type DmlPolicyRecord,
  type DshScenarioFileContentRecord,
  type DshScenarioScopeInput,
  type DshStandardScenarioRecord,
  type IdentityCredentialRecord,
  type IdentityRouteRecord,
  type ManagedDmlFieldRuleRecord,
  type Page,
  type PlatformUserRecord,
  type RuntimeSettingKey,
  type RuntimeSettingRecord,
  type SalesforceApiCallRecord,
  type ToolControlRecord,
} from '../index.js';
import type {
  AuditEventCreateInput,
  AuditPayloadEvidenceCreateInput,
  AuditWrite,
  BusinessUnitCreateInput,
  BusinessUnitUpdateInput,
  ControlPlaneRepositories,
  ControlPlaneRepositoriesWithAuditTrace,
  DiagnosticConfigWriteInput,
  DmlPolicyCreateInput,
  DmlPolicyUpdateInput,
  IdentityRouteCreateInput,
  IdentityRouteUpdateInput,
  ListOptions,
  ManagedDmlFieldRuleCreateInput,
  ManagedDmlFieldRuleUpdateInput,
  PlatformUserCreateInput,
  PlatformUserListOptions,
  PlatformUserUpdateInput,
  SalesforceApiCallCreateInput,
  ToolControlWriteInput,
} from '../repositories.js';
import type { TransactionalControlPlaneStore } from '../store.js';

const TEST_TIME = '2026-01-01T00:00:00.000Z';

export class InMemoryControlPlaneStore implements TransactionalControlPlaneStore {
  private routes = new Map<string, IdentityRouteRecord>();
  private credentials = new Map<string, IdentityCredentialRecord>();
  private tools = new Map<string, ToolControlRecord>();
  private dmlPolicies = new Map<string, DmlPolicyRecord>();
  private attachmentStaging = new Map<string, AttachmentStagingRecord>();
  private managedDmlFieldRules = new Map<string, ManagedDmlFieldRuleRecord>();
  private diagnostic: DiagnosticConfigRecord | undefined;
  private settings = new Map<RuntimeSettingKey, RuntimeSettingRecord>();
  private dshScenarios = new Map<string, DshStandardScenarioRecord>();
  private dshScenarioFiles = new Map<string, DshScenarioFileContentRecord>();
  private businessUnits = new Map<string, BusinessUnitRecord>();
  private platformUsers = new Map<string, PlatformUserRecord>();
  private scenarioClock = 0;
  private audits: AuditRecord[] = [];
  private auditEvents: AuditEventRecord[] = [];
  private salesforceApiCalls: SalesforceApiCallRecord[] = [];
  private auditPayloads: AuditPayloadEvidenceRecord[] = [];
  private nextEntityId = 1;
  private nextAuditId = 1;
  private nextAuditDetailId = 1;
  private failAudit = false;

  public readonly repositories: ControlPlaneRepositoriesWithAuditTrace;

  public constructor() {
    this.repositories = Object.freeze({
      identityRoutes: {
        list: async (options) => {
          const keyword = options.keyword?.trim().toLocaleLowerCase('en-US');
          const routes = [...this.routes.values()].filter((record) => !keyword
            || record.platformUserId.toLocaleLowerCase('en-US').includes(keyword)
            || record.userName.toLocaleLowerCase('en-US').includes(keyword)
            || record.salesforceUsername.toLocaleLowerCase('en-US').includes(keyword)
            || (record.remark ?? '').toLocaleLowerCase('en-US').includes(keyword));
          return makeTotalPage(routes.sort((a, b) => a.platformUserId.localeCompare(b.platformUserId)), options);
        },
        countActive: async () => [...this.routes.values()].filter((record) => record.enabled).length,
        getById: async (id) => this.routes.get(id),
        getByPlatformUserId: async (platformUserId) => [...this.routes.values()].find((record) => record.platformUserId === platformUserId),
        findActiveByPlatformUserId: async (platformUserId) => [...this.routes.values()].find(
          (record) => record.enabled && record.platformUserId === platformUserId,
        ),
        listActiveSalesforceUsernames: async () => Object.freeze(
          [...this.routes.values()].filter((record) => record.enabled).map((record) => record.salesforceUsername),
        ),
        create: async (input) => this.createRoute(input),
        update: async (id, input) => this.updateRoute(id, input),
        disable: async (id, rowVersion) => {
          const current = this.required(this.routes.get(id), 'Identity route');
          return this.updateRoute(id, { ...current, enabled: false, rowVersion });
        },
        delete: async (id, rowVersion) => {
          const current = this.required(this.routes.get(id), 'Identity route');
          this.assertVersion(current.rowVersion, rowVersion);
          this.routes.delete(id);
        },
      },
      identityCredentials: {
        getById: async (id) => this.credentials.get(id),
        getByTokenHash: async (tokenHash) => [...this.credentials.values()].find((record) => record.tokenHash === tokenHash),
        getActiveByRouteId: async (identityRouteId) => [...this.credentials.values()].find(
          (record) => record.identityRouteId === identityRouteId && record.status === 'ACTIVE',
        ),
        listActiveByRouteIds: async (identityRouteIds) => Object.freeze([...this.credentials.values()].filter(
          (record) => identityRouteIds.includes(record.identityRouteId) && record.status === 'ACTIVE',
        )),
        listByRouteId: async (identityRouteId) => Object.freeze([...this.credentials.values()].filter(
          (record) => record.identityRouteId === identityRouteId,
        )),
        create: async (input) => {
          if ([...this.credentials.values()].some(
            (record) => record.tokenHash === input.tokenHash
              || (record.identityRouteId === input.identityRouteId && record.status === 'ACTIVE'),
          )) throw conflict();
          const record = Object.freeze({
            id: this.entityId(),
            identityRouteId: input.identityRouteId,
            credentialType: input.credentialType,
            tokenHash: input.tokenHash,
            tokenCiphertext: input.tokenCiphertext,
            tokenLast4: input.tokenLast4,
            status: 'ACTIVE' as const,
            generatedAt: input.generatedAt.toISOString(),
            lastUsedAt: null,
            revokedAt: null,
            rowVersion: '1',
            createdAt: TEST_TIME,
            updatedAt: TEST_TIME,
          });
          this.credentials.set(record.id, record);
          return record;
        },
        revoke: async (id, rowVersion, revokedAt) => {
          const current = this.required(this.credentials.get(id), 'Identity credential');
          this.assertVersion(current.rowVersion, rowVersion);
          if (current.status !== 'ACTIVE') this.assertVersion(current.rowVersion, '__revoked__');
          const updated = Object.freeze({
            ...current,
            status: 'REVOKED' as const,
            tokenCiphertext: null,
            revokedAt: revokedAt.toISOString(),
            rowVersion: incrementVersion(current.rowVersion),
            updatedAt: TEST_TIME,
          });
          this.credentials.set(id, updated);
          return updated;
        },
        markLastUsed: async (id, usedAt) => {
          const current = this.credentials.get(id);
          if (!current || current.status !== 'ACTIVE') return;
          this.credentials.set(id, Object.freeze({ ...current, lastUsedAt: usedAt.toISOString(), updatedAt: TEST_TIME }));
        },
        deleteByRouteId: async (identityRouteId) => {
          for (const [id, credential] of this.credentials) {
            if (credential.identityRouteId === identityRouteId) this.credentials.delete(id);
          }
        },
      },
      tools: {
        list: async (options) => makePage([...this.tools.values()].sort((a, b) => a.toolName.localeCompare(b.toolName)), options),
        countEnabled: async () => [...this.tools.values()].filter((record) => record.enabled).length,
        getByName: async (toolName) => this.tools.get(toolName),
        listEnabledNames: async () => Object.freeze([...this.tools.values()].filter((record) => record.enabled).map((record) => record.toolName).sort()),
        createIfAbsent: async (toolName, enabled, remark) => {
          const existing = this.tools.get(toolName);
          if (existing) return existing;
          const created = Object.freeze({
            id: this.entityId(), toolName, enabled, remark, rowVersion: '1', createdAt: TEST_TIME, updatedAt: TEST_TIME,
          });
          this.tools.set(toolName, created);
          return created;
        },
        update: async (toolName, input) => this.updateTool(toolName, input),
      },
      dmlPolicies: {
        list: async (options) => makePage([...this.dmlPolicies.values()].sort((a, b) => a.objectApiName.localeCompare(b.objectApiName)), options),
        countEnabled: async () => [...this.dmlPolicies.values()].filter((record) => record.enabled).length,
        getById: async (id) => this.dmlPolicies.get(id),
        getByObjectApiName: async (objectApiName) => [...this.dmlPolicies.values()].find(
          (record) => record.objectApiName.toLocaleLowerCase('en-US') === objectApiName.toLocaleLowerCase('en-US'),
        ),
        listEnabled: async () => Object.freeze([...this.dmlPolicies.values()].filter((record) => record.enabled)),
        create: async (input) => this.createDml(input),
        update: async (id, input) => this.updateDml(id, input),
        disable: async (id, rowVersion) => {
          const current = this.required(this.dmlPolicies.get(id), 'DML policy');
          return this.updateDml(id, { ...current, enabled: false, rowVersion });
        },
      },
      attachmentStaging: {
        create: async (input) => {
          if ([...this.attachmentStaging.values()].some((record) => record.attachmentRef === input.attachmentRef)) {
            throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFLICT', 'This attachment reference is already staged.');
          }
          const record: AttachmentStagingRecord = Object.freeze({
            id: this.entityId(),
            attachmentRef: input.attachmentRef,
            platformUserId: input.platformUserId,
            sourceChannel: input.sourceChannel,
            runId: input.runId,
            fileName: input.fileName,
            mimeType: input.mimeType,
            byteSize: input.byteSize,
            contentSha256: input.contentSha256,
            stagedPath: input.stagedPath,
            state: 'STAGED' as const,
            failureCode: null,
            createdAt: input.createdAt.toISOString(),
            expiresAt: input.expiresAt.toISOString(),
            consumedAt: null,
            bytesRemovedAt: null,
          });
          this.attachmentStaging.set(record.id, record);
          return record;
        },
        getByRef: async (attachmentRef) => [...this.attachmentStaging.values()].find(
          (record) => record.attachmentRef === attachmentRef,
        ),
        claimUpload: async (id, owner, now) => {
          const current = this.attachmentStaging.get(id);
          if (!current || current.platformUserId !== owner || !['STAGED', 'RETRYABLE'].includes(current.state)
            || current.bytesRemovedAt || Date.parse(current.expiresAt) <= now.getTime()) return false;
          this.attachmentStaging.set(id, Object.freeze({ ...current, state: 'UPLOADING', failureCode: null }));
          return true;
        },
        releaseUpload: async (id) => {
          const current = this.attachmentStaging.get(id);
          if (current?.state === 'UPLOADING') this.attachmentStaging.set(id, Object.freeze({ ...current, state: 'STAGED' }));
        },
        markConsumed: async (id, consumedAt) => {
          const current = this.attachmentStaging.get(id);
          if (!current || !['UPLOADING', 'OUTCOME_UNKNOWN'].includes(current.state)) return;
          this.attachmentStaging.set(id, Object.freeze({
            ...current, state: 'CONSUMED', failureCode: null, consumedAt: consumedAt.toISOString(),
          }));
        },
        markFailed: async (id, failureCode, retryable = false) => {
          const current = this.attachmentStaging.get(id);
          if (!current || !['STAGED', 'RETRYABLE', 'UPLOADING'].includes(current.state)) return false;
          this.attachmentStaging.set(id, Object.freeze({ ...current, state: retryable ? 'RETRYABLE' : 'FAILED', failureCode }));
          return true;
        },
        markOutcomeUnknown: async (id) => {
          const current = this.attachmentStaging.get(id);
          if (current?.state === 'UPLOADING') this.attachmentStaging.set(id, Object.freeze({
            ...current, state: 'OUTCOME_UNKNOWN', failureCode: 'MCP_ATTACHMENT_OUTCOME_UNKNOWN',
          }));
        },
        markExpired: async (id, now) => {
          const current = this.attachmentStaging.get(id);
          if (!current || current.bytesRemovedAt || (current.state === 'UPLOADING' && Date.parse(current.expiresAt) > now.getTime())) return false;
          this.attachmentStaging.set(id, Object.freeze({ ...current,
            state: current.state === 'UPLOADING' ? 'OUTCOME_UNKNOWN' : ['STAGED', 'RETRYABLE'].includes(current.state) ? 'EXPIRED' : current.state,
          }));
          return true;
        },
        markBytesRemoved: async (id, now) => {
          const current = this.attachmentStaging.get(id);
          if (current) this.attachmentStaging.set(id, Object.freeze({ ...current, bytesRemovedAt: now.toISOString() }));
        },
        listExpired: async (now, limit) => Object.freeze(
          [...this.attachmentStaging.values()]
            .filter((record) => !record.bytesRemovedAt && Date.parse(record.expiresAt) <= now.getTime())
            .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt) || Number(a.id) - Number(b.id))
            .slice(0, limit),
        ),
        listStagedByOwner: async (platformUserId) => Object.freeze(
          [...this.attachmentStaging.values()]
            .filter((record) => !record.bytesRemovedAt && record.platformUserId === platformUserId)
            .sort((a, b) => Number(a.id) - Number(b.id)),
        ),
        deleteById: async (id) => { this.attachmentStaging.delete(id); },
      },
      managedDmlFieldRules: {
        listByDmlPolicyId: async (dmlPolicyId, options) => makePage(
          [...this.managedDmlFieldRules.values()]
            .filter((record) => record.dmlPolicyId === dmlPolicyId)
            .sort((a, b) => a.targetFieldApiName.localeCompare(b.targetFieldApiName)),
          options,
        ),
        getById: async (id) => this.managedDmlFieldRules.get(id),
        listEnabledByDmlPolicyIds: async (dmlPolicyIds) => Object.freeze(
          [...this.managedDmlFieldRules.values()].filter(
            (record) => record.enabled && dmlPolicyIds.includes(record.dmlPolicyId),
          ),
        ),
        create: async (input) => this.createManagedDmlFieldRule(input),
        update: async (id, input) => this.updateManagedDmlFieldRule(id, input),
        disable: async (id, rowVersion) => {
          const current = this.required(this.managedDmlFieldRules.get(id), 'Managed DML field rule');
          return this.updateManagedDmlFieldRule(id, { ...current, enabled: false, rowVersion });
        },
        delete: async (id, rowVersion) => {
          const current = this.required(this.managedDmlFieldRules.get(id), 'Managed DML field rule');
          this.assertVersion(current.rowVersion, rowVersion);
          this.managedDmlFieldRules.delete(id);
        },
      },
      diagnostic: {
        get: async () => this.diagnostic,
        upsert: async (input) => this.upsertDiagnostic(input),
        recordVerification: async (input) => {
          const current = this.required(this.diagnostic, 'Diagnostic config');
          this.assertVersion(current.rowVersion, input.rowVersion);
          const updated = Object.freeze({
            ...current,
            verificationStatus: input.status,
            lastVerifiedAt: TEST_TIME,
            lastErrorCode: input.errorCode,
            lastErrorMessageSafe: input.errorMessageSafe,
            rowVersion: incrementVersion(current.rowVersion),
            updatedAt: TEST_TIME,
          });
          this.diagnostic = updated;
          return updated;
        },
      },
      runtimeSettings: {
        list: async () => Object.freeze([...this.settings.values()].sort((a, b) => a.settingKey.localeCompare(b.settingKey))),
        get: async (key) => this.settings.get(key),
        upsert: async (key, value, rowVersion) => {
          const current = this.settings.get(key);
          if (current) this.assertVersion(current.rowVersion, rowVersion);
          const updated = Object.freeze({
            settingKey: key,
            settingValue: value,
            rowVersion: current ? incrementVersion(current.rowVersion) : '1',
            updatedAt: TEST_TIME,
          });
          this.settings.set(key, updated);
          return updated;
        },
      },
      dshScenarios: {
        listVisible: async (includeArchived, businessSystem, visibility) => Object.freeze(
          [...this.dshScenarios.values()]
            .filter((record) => record.status === 'PUBLISHED' || (includeArchived && record.status === 'ARCHIVED'))
            // MySQL matches the column with `=`, which is case-insensitive under the table's
            // `ai_ci` collation; the fake store has to reproduce that or the tests would pass on
            // a filter production rejects.
            .filter((record) => businessSystem === undefined
              || record.businessSystem.toLocaleLowerCase('en-US') === businessSystem.toLocaleLowerCase('en-US'))
            .filter((record) => visibility === undefined || matchesScope(record, visibility))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.scenarioId.localeCompare(b.scenarioId)),
        ),
        listDeletedIds: async () => Object.freeze(
          [...this.dshScenarios.values()].filter((record) => record.status === 'DELETED')
            .map((record) => record.scenarioId).sort(),
        ),
        getById: async (scenarioId) => this.dshScenarios.get(scenarioId),
        getByIdForUpdate: async (scenarioId) => this.dshScenarios.get(scenarioId),
        insert: async (input) => {
          if (this.dshScenarios.has(input.scenarioId)) throw conflict();
          const record: DshStandardScenarioRecord = Object.freeze({
            scenarioId: input.scenarioId,
            title: input.title,
            category: input.category,
            businessSystem: input.businessSystem,
            description: input.description,
            version: input.version,
            revision: input.revision,
            scenarioPayload: input.scenarioPayload,
            presetAttachments: Object.freeze([...input.presetAttachments]),
            status: input.status,
            scopeMode: input.scope.scopeMode,
            businessUnitApis: Object.freeze([...input.scope.businessUnitApis]),
            allowedPlatformUserIds: Object.freeze([...input.scope.allowedPlatformUserIds]),
            createdByPlatformUid: input.createdByPlatformUid,
            createdByCrmUser: input.createdByCrmUser,
            updatedByPlatformUid: input.updatedByPlatformUid,
            createdAt: TEST_TIME,
            updatedAt: TEST_TIME,
          });
          this.dshScenarios.set(record.scenarioId, record);
          return record;
        },
        update: async (scenarioId, patch) => {
          const current = this.required(this.dshScenarios.get(scenarioId), 'Standard scenario');
          const updated: DshStandardScenarioRecord = Object.freeze({
            ...current,
            title: patch.title,
            category: patch.category,
            businessSystem: patch.businessSystem,
            description: patch.description,
            version: patch.version,
            revision: patch.revision,
            scenarioPayload: patch.scenarioPayload,
            presetAttachments: Object.freeze([...patch.presetAttachments]),
            status: patch.status,
            scopeMode: patch.scope.scopeMode,
            businessUnitApis: Object.freeze([...patch.scope.businessUnitApis]),
            allowedPlatformUserIds: Object.freeze([...patch.scope.allowedPlatformUserIds]),
            updatedByPlatformUid: patch.updatedByPlatformUid,
            // Deterministic ordering for the fake store's list: each write advances the instant.
            updatedAt: this.nextScenarioInstant(),
          });
          this.dshScenarios.set(scenarioId, updated);
          return updated;
        },
        listScopes: async (scenarioIds) => {
          const scopes = new Map<string, DshScenarioScopeInput>();
          for (const record of this.dshScenarios.values()) {
            if (scenarioIds !== undefined && !scenarioIds.includes(record.scenarioId)) continue;
            scopes.set(record.scenarioId, Object.freeze({
              scopeMode: record.scopeMode,
              businessUnitApis: record.businessUnitApis,
              allowedPlatformUserIds: record.allowedPlatformUserIds,
            }));
          }
          return scopes;
        },
        listFiles: async (scenarioId) => Object.freeze(
          [...this.dshScenarioFiles.values()]
            .filter((record) => record.scenarioId === scenarioId)
            .sort((a, b) => a.attachmentId.localeCompare(b.attachmentId))
            .map(({ content: _content, ...meta }) => Object.freeze(meta)),
        ),
        getFile: async (scenarioId, attachmentId) => {
          const record = this.dshScenarioFiles.get(attachmentId);
          return record && record.scenarioId === scenarioId ? record : undefined;
        },
        insertFile: async (input) => {
          if (this.dshScenarioFiles.has(input.attachmentId)) throw conflict();
          const record: DshScenarioFileContentRecord = Object.freeze({
            attachmentId: input.attachmentId,
            scenarioId: input.scenarioId,
            fileName: input.fileName,
            mimeType: input.mimeType,
            fileSize: input.fileSize,
            sha256: input.sha256,
            createdAt: TEST_TIME,
            content: Buffer.from(input.content),
          });
          this.dshScenarioFiles.set(record.attachmentId, record);
          const { content: _content, ...meta } = record;
          return Object.freeze(meta);
        },
        deleteFile: async (scenarioId, attachmentId) => {
          const record = this.dshScenarioFiles.get(attachmentId);
          if (!record || record.scenarioId !== scenarioId) return false;
          this.dshScenarioFiles.delete(attachmentId);
          return true;
        },
        deleteFilesForScenario: async (scenarioId) => {
          let removed = 0;
          for (const [id, record] of this.dshScenarioFiles) {
            if (record.scenarioId !== scenarioId) continue;
            this.dshScenarioFiles.delete(id);
            removed += 1;
          }
          return removed;
        },
      },
      businessUnits: {
        list: async (includeDisabled) => Object.freeze(
          [...this.businessUnits.values()]
            .filter((record) => includeDisabled || record.enabled)
            .sort((a, b) => a.businessUnitApi.localeCompare(b.businessUnitApi)),
        ),
        getByApi: async (businessUnitApi) => this.businessUnits.get(businessUnitApi),
        findExistingApis: async (businessUnitApis) => Object.freeze(
          businessUnitApis.filter((api) => this.businessUnits.has(api)),
        ),
        create: async (input: BusinessUnitCreateInput) => {
          if (this.businessUnits.has(input.businessUnitApi)) throw conflict();
          const record: BusinessUnitRecord = Object.freeze({
            ...input,
            id: this.entityId(),
            rowVersion: '1',
            createdAt: TEST_TIME,
            updatedAt: TEST_TIME,
          });
          this.businessUnits.set(record.businessUnitApi, record);
          return record;
        },
        update: async (businessUnitApi, input: BusinessUnitUpdateInput) => {
          const current = this.required(this.businessUnits.get(businessUnitApi), 'Business unit');
          this.assertVersion(current.rowVersion, input.rowVersion);
          const updated: BusinessUnitRecord = Object.freeze({
            ...current,
            label: input.label,
            enabled: input.enabled,
            remark: input.remark,
            rowVersion: incrementVersion(current.rowVersion),
            updatedAt: TEST_TIME,
          });
          this.businessUnits.set(businessUnitApi, updated);
          return updated;
        },
        delete: async (businessUnitApi, rowVersion) => {
          const current = this.required(this.businessUnits.get(businessUnitApi), 'Business unit');
          this.assertVersion(current.rowVersion, rowVersion);
          this.businessUnits.delete(businessUnitApi);
        },
        countScenarioReferences: async (businessUnitApi) => [...this.dshScenarios.values()]
          .filter((record) => record.scopeMode === 'RESTRICTED' && record.businessUnitApis.includes(businessUnitApi))
          .length,
        countUserReferences: async (businessUnitApi) => [...this.platformUsers.values()]
          .filter((record) => record.businessUnitApi === businessUnitApi).length,
      },
      platformUsers: {
        list: async (options: PlatformUserListOptions) => {
          const keyword = options.keyword?.trim().toLocaleLowerCase('en-US');
          const records = [...this.platformUsers.values()]
            .filter((record) => options.includeDisabled === true || record.enabled)
            .filter((record) => options.businessUnitApi === undefined || record.businessUnitApi === options.businessUnitApi)
            .filter((record) => options.unclassified !== true || record.businessUnitApi === null)
            .filter((record) => !keyword
              || record.platformUserId.toLocaleLowerCase('en-US').includes(keyword)
              || record.userName.toLocaleLowerCase('en-US').includes(keyword)
              || (record.remark ?? '').toLocaleLowerCase('en-US').includes(keyword))
            .sort((a, b) => a.platformUserId.localeCompare(b.platformUserId));
          return makeTotalPage(records, options);
        },
        getByPlatformUserId: async (platformUserId) => this.platformUsers.get(platformUserId),
        create: async (input: PlatformUserCreateInput) => {
          if (this.platformUsers.has(input.platformUserId)) throw conflict();
          const record: PlatformUserRecord = Object.freeze({
            ...input,
            id: this.entityId(),
            rowVersion: '1',
            createdAt: TEST_TIME,
            updatedAt: TEST_TIME,
          });
          this.platformUsers.set(record.platformUserId, record);
          return record;
        },
        update: async (platformUserId, input: PlatformUserUpdateInput) => {
          const current = this.required(this.platformUsers.get(platformUserId), 'Platform user');
          this.assertVersion(current.rowVersion, input.rowVersion);
          const updated: PlatformUserRecord = Object.freeze({
            ...current,
            userName: input.userName,
            businessUnitApi: input.businessUnitApi,
            enabled: input.enabled,
            remark: input.remark,
            rowVersion: incrementVersion(current.rowVersion),
            updatedAt: TEST_TIME,
          });
          this.platformUsers.set(platformUserId, updated);
          return updated;
        },
        delete: async (platformUserId, rowVersion) => {
          const current = this.required(this.platformUsers.get(platformUserId), 'Platform user');
          this.assertVersion(current.rowVersion, rowVersion);
          this.platformUsers.delete(platformUserId);
        },
      },
      audits: {
        append: async (event) => this.appendAudit(event),
        getById: async (id) => this.audits.find((record) => record.id === id),
        search: async (filter) => {
          const items = this.audits.filter((record) =>
            (!filter.occurredFrom || record.occurredAt >= filter.occurredFrom.toISOString()) &&
            (!filter.occurredTo || record.occurredAt <= filter.occurredTo.toISOString()) &&
            (!filter.auditId || record.id === filter.auditId || record.publicAuditId === filter.auditId) &&
            (!filter.result || record.result === filter.result) &&
            (!filter.outcome || record.outcome === filter.outcome) &&
            (!filter.toolName || record.toolName === filter.toolName) &&
            (!filter.correlationId || record.correlationId === filter.correlationId) &&
            (!filter.actorAdmin || record.actorAdmin === filter.actorAdmin) &&
            (!filter.platformUserId || record.platformUserId === filter.platformUserId) &&
            (!filter.salesforceUsername || record.salesforceUsername === filter.salesforceUsername) &&
            (!filter.errorCode || record.errorCode === filter.errorCode) &&
            (!filter.objectApiName || record.objectApiName === filter.objectApiName) &&
            (!filter.recordId || record.recordId === filter.recordId) &&
            (!filter.auditKind || record.auditKind === filter.auditKind) &&
            (!filter.auditIntegrityStatus || record.auditIntegrityStatus === filter.auditIntegrityStatus),
          );
          return makePage(items.reverse(), filter);
        },
        countSince: async () => Object.freeze({
          total: this.audits.length,
          pass: this.audits.filter((record) => record.result === 'PASS').length,
          blocked: this.audits.filter((record) => record.result === 'BLOCKED').length,
          error: this.audits.filter((record) => record.result === 'ERROR').length,
          unknown: this.audits.filter((record) => record.outcome === 'UNKNOWN').length,
        }),
      },
      auditTraces: {
        createCall: async (input) => this.appendAudit({ ...input, channel: 'MCP', toolName: input.toolName, auditKind: 'MCP_TOOL_CALL' }),
        getByPublicAuditId: async (publicAuditId) => this.audits.find((record) => record.publicAuditId === publicAuditId),
        createEvent: async (input) => this.createAuditEvent(input),
        listEvents: async (auditId, options) => makePage(
          this.auditEvents.filter((record) => record.auditId === auditId).sort((a, b) => a.sequence - b.sequence),
          options,
        ),
        createSalesforceApiCall: async (input) => this.createSalesforceApiCall(input),
        listSalesforceApiCalls: async (auditId, options) => makePage(
          this.salesforceApiCalls.filter((record) => record.auditId === auditId).sort((a, b) => a.sequence - b.sequence),
          options,
        ),
        createPayloadEvidence: async (input) => this.createAuditPayload(input),
        getPayloadEvidenceById: async (id) => this.auditPayloads.find((record) => record.id === id),
        listPayloadEvidenceMetadata: async (auditId, options) => makePage(
          this.auditPayloads.filter((record) => record.auditId === auditId).map(toPayloadMetadata),
          options,
        ),
        listPayloadEvidence: async (auditId, options) => makePage(
          this.auditPayloads.filter((record) => record.auditId === auditId),
          options,
        ),
      },
    });
  }

  public setAuditFailure(value: boolean): void {
    this.failAudit = value;
  }

  public async transaction<T>(work: (repositories: ControlPlaneRepositories) => Promise<T>): Promise<T> {
    const snapshot = {
      routes: new Map(this.routes),
      credentials: new Map(this.credentials),
      tools: new Map(this.tools),
      dmlPolicies: new Map(this.dmlPolicies),
      attachmentStaging: new Map(this.attachmentStaging),
      managedDmlFieldRules: new Map(this.managedDmlFieldRules),
      diagnostic: this.diagnostic,
      settings: new Map(this.settings),
      dshScenarios: new Map(this.dshScenarios),
      dshScenarioFiles: new Map(this.dshScenarioFiles),
      businessUnits: new Map(this.businessUnits),
      platformUsers: new Map(this.platformUsers),
      scenarioClock: this.scenarioClock,
      audits: [...this.audits],
      auditEvents: [...this.auditEvents],
      salesforceApiCalls: [...this.salesforceApiCalls],
      auditPayloads: [...this.auditPayloads],
      nextEntityId: this.nextEntityId,
      nextAuditId: this.nextAuditId,
      nextAuditDetailId: this.nextAuditDetailId,
    };
    try {
      return await work(this.repositories);
    } catch (error) {
      this.routes = snapshot.routes;
      this.credentials = snapshot.credentials;
      this.tools = snapshot.tools;
      this.dmlPolicies = snapshot.dmlPolicies;
      this.attachmentStaging = snapshot.attachmentStaging;
      this.managedDmlFieldRules = snapshot.managedDmlFieldRules;
      this.diagnostic = snapshot.diagnostic;
      this.settings = snapshot.settings;
      this.dshScenarios = snapshot.dshScenarios;
      this.dshScenarioFiles = snapshot.dshScenarioFiles;
      this.businessUnits = snapshot.businessUnits;
      this.platformUsers = snapshot.platformUsers;
      this.scenarioClock = snapshot.scenarioClock;
      this.audits = snapshot.audits;
      this.auditEvents = snapshot.auditEvents;
      this.salesforceApiCalls = snapshot.salesforceApiCalls;
      this.auditPayloads = snapshot.auditPayloads;
      this.nextEntityId = snapshot.nextEntityId;
      this.nextAuditId = snapshot.nextAuditId;
      this.nextAuditDetailId = snapshot.nextAuditDetailId;
      throw error;
    }
  }

  private async createRoute(input: IdentityRouteCreateInput): Promise<IdentityRouteRecord> {
    if ([...this.routes.values()].some((record) => record.platformUserId === input.platformUserId)) throw conflict();
    const record = Object.freeze({
      ...input,
      canManageDshScenarios: input.canManageDshScenarios ?? false,
      id: this.entityId(),
      rowVersion: '1',
      createdAt: TEST_TIME,
      updatedAt: TEST_TIME,
    });
    this.routes.set(record.id, record);
    return record;
  }

  private async updateRoute(id: string, input: IdentityRouteUpdateInput): Promise<IdentityRouteRecord> {
    const current = this.required(this.routes.get(id), 'Identity route');
    this.assertVersion(current.rowVersion, input.rowVersion);
    if ([...this.routes.values()].some((record) => record.id !== id && record.platformUserId === input.platformUserId)) throw conflict();
    const updated = Object.freeze({ ...current, ...input, rowVersion: incrementVersion(current.rowVersion), updatedAt: TEST_TIME });
    this.routes.set(id, updated);
    return updated;
  }

  /** Monotonic fake clock so the in-memory list can order by `updatedAt` like the real query. */
  private nextScenarioInstant(): string {
    this.scenarioClock += 1;
    return new Date(Date.parse(TEST_TIME) + this.scenarioClock * 1_000).toISOString();
  }

  private async updateTool(toolName: string, input: ToolControlWriteInput): Promise<ToolControlRecord> {
    const current = this.required(this.tools.get(toolName), 'Tool control');
    this.assertVersion(current.rowVersion, input.rowVersion);
    const updated = Object.freeze({
      ...current, enabled: input.enabled, remark: input.remark,
      rowVersion: incrementVersion(current.rowVersion), updatedAt: TEST_TIME,
    });
    this.tools.set(toolName, updated);
    return updated;
  }

  private async createDml(input: DmlPolicyCreateInput): Promise<DmlPolicyRecord> {
    if ([...this.dmlPolicies.values()].some(
      (record) => record.objectApiName.toLocaleLowerCase('en-US') === input.objectApiName.toLocaleLowerCase('en-US'),
    )) throw conflict();
    const record = Object.freeze({ ...input, id: this.entityId(), rowVersion: '1', createdAt: TEST_TIME, updatedAt: TEST_TIME });
    this.dmlPolicies.set(record.id, record);
    return record;
  }

  private async updateDml(id: string, input: DmlPolicyUpdateInput): Promise<DmlPolicyRecord> {
    const current = this.required(this.dmlPolicies.get(id), 'DML policy');
    this.assertVersion(current.rowVersion, input.rowVersion);
    const updated = Object.freeze({ ...current, ...input, rowVersion: incrementVersion(current.rowVersion), updatedAt: TEST_TIME });
    this.dmlPolicies.set(id, updated);
    return updated;
  }

  private async createManagedDmlFieldRule(input: ManagedDmlFieldRuleCreateInput): Promise<ManagedDmlFieldRuleRecord> {
    if ([...this.managedDmlFieldRules.values()].some((record) => record.dmlPolicyId === input.dmlPolicyId
      && record.targetFieldApiName.toLocaleLowerCase('en-US') === input.targetFieldApiName.toLocaleLowerCase('en-US'))) {
      throw conflict();
    }
    const record = Object.freeze({ ...input, id: this.entityId(), rowVersion: '1', createdAt: TEST_TIME, updatedAt: TEST_TIME });
    this.managedDmlFieldRules.set(record.id, record);
    return record;
  }

  private async updateManagedDmlFieldRule(
    id: string,
    input: ManagedDmlFieldRuleUpdateInput,
  ): Promise<ManagedDmlFieldRuleRecord> {
    const current = this.required(this.managedDmlFieldRules.get(id), 'Managed DML field rule');
    this.assertVersion(current.rowVersion, input.rowVersion);
    if ([...this.managedDmlFieldRules.values()].some((record) => record.id !== id
      && record.dmlPolicyId === current.dmlPolicyId
      && record.targetFieldApiName.toLocaleLowerCase('en-US') === input.targetFieldApiName.toLocaleLowerCase('en-US'))) {
      throw conflict();
    }
    const updated = Object.freeze({ ...current, ...input, rowVersion: incrementVersion(current.rowVersion), updatedAt: TEST_TIME });
    this.managedDmlFieldRules.set(id, updated);
    return updated;
  }

  private async upsertDiagnostic(input: DiagnosticConfigWriteInput): Promise<DiagnosticConfigRecord> {
    if (this.diagnostic) this.assertVersion(this.diagnostic.rowVersion, input.rowVersion);
    const current = this.diagnostic;
    const updated = Object.freeze({
      id: '1' as const,
      salesforceUsername: input.salesforceUsername,
      enabled: input.enabled,
      verificationStatus: 'NOT_VERIFIED' as const,
      lastVerifiedAt: null,
      lastErrorCode: null,
      lastErrorMessageSafe: null,
      testMetadataType: input.testMetadataType,
      testMetadataFullName: input.testMetadataFullName,
      rowVersion: current ? incrementVersion(current.rowVersion) : '1',
      createdAt: current?.createdAt ?? TEST_TIME,
      updatedAt: TEST_TIME,
    });
    this.diagnostic = updated;
    return updated;
  }

  private async appendAudit(event: AuditWrite): Promise<AuditRecord> {
    if (this.failAudit) throw new Error('simulated audit persistence failure');
    const id = String(this.nextAuditId++);
    const record: AuditRecord = Object.freeze({
      id,
      publicAuditId: event.publicAuditId ?? `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
      auditKind: event.auditKind ?? (event.channel === 'ADMIN'
        ? 'ADMIN_ACTION'
        : event.operation === 'BUNTU_TOKEN_VALIDATE'
          ? 'IDENTITY_VALIDATION'
          : 'RUNTIME_EVENT'),
      occurredAt: event.occurredAt.toISOString(),
      startedAt: event.startedAt?.toISOString() ?? null,
      completedAt: event.completedAt?.toISOString() ?? null,
      correlationId: event.correlationId,
      channel: event.channel,
      clientId: event.clientId ?? null,
      actorAdmin: event.actorAdmin ?? null,
      platformUserId: event.platformUserId ?? null,
      salesforceUsername: event.salesforceUsername ?? null,
      executionRole: event.executionRole ?? null,
      identitySource: event.identitySource ?? null,
      identityCredentialId: event.identityCredentialId ?? null,
      toolName: event.toolName ?? null,
      operation: event.operation ?? null,
      objectApiName: event.objectApiName ?? null,
      recordId: event.recordId ?? null,
      result: event.result,
      outcome: event.outcome ?? null,
      errorCode: event.errorCode ?? null,
      errorMessageSafe: event.errorMessageSafe ?? null,
      auditIntegrityStatus: event.auditIntegrityStatus ?? 'PARTIAL',
      durationMs: event.durationMs ?? null,
      requestSummary: event.requestSummary ?? null,
      responseSummary: event.responseSummary ?? null,
      createdAt: TEST_TIME,
    });
    this.audits.push(record);
    return record;
  }

  private async createAuditEvent(input: AuditEventCreateInput): Promise<AuditEventRecord> {
    this.required(this.audits.find((record) => record.id === input.auditId && record.auditKind === 'MCP_TOOL_CALL'), 'Audit call');
    if (this.auditEvents.some((record) => record.auditId === input.auditId && record.sequence === input.sequence)) throw conflict();
    if (input.parentEventId) {
      this.required(this.auditEvents.find((record) => record.id === input.parentEventId && record.auditId === input.auditId), 'Parent audit event');
    }
    const record: AuditEventRecord = Object.freeze({
      id: String(this.nextAuditDetailId++),
      auditId: input.auditId,
      sequence: input.sequence,
      parentEventId: input.parentEventId ?? null,
      eventCategory: input.eventCategory,
      eventType: input.eventType,
      eventName: input.eventName,
      startedAt: input.startedAt.toISOString(),
      completedAt: input.completedAt?.toISOString() ?? null,
      durationMs: input.durationMs ?? null,
      status: input.status,
      errorCode: input.errorCode ?? null,
      safeSummary: input.safeSummary ?? null,
      createdAt: TEST_TIME,
    });
    this.auditEvents.push(record);
    return record;
  }

  private async createSalesforceApiCall(input: SalesforceApiCallCreateInput): Promise<SalesforceApiCallRecord> {
    this.required(this.audits.find((record) => record.id === input.auditId && record.auditKind === 'MCP_TOOL_CALL'), 'Audit call');
    if (this.salesforceApiCalls.some((record) => record.auditId === input.auditId && record.sequence === input.sequence)) throw conflict();
    if (input.auditEventId) {
      this.required(this.auditEvents.find((record) => record.id === input.auditEventId && record.auditId === input.auditId), 'Audit event');
    }
    const record: SalesforceApiCallRecord = Object.freeze({
      id: String(this.nextAuditDetailId++),
      publicApiCallId: input.publicApiCallId ?? randomUUID(),
      auditId: input.auditId,
      auditEventId: input.auditEventId ?? null,
      sequence: input.sequence,
      salesforceUsername: input.salesforceUsername ?? null,
      transportKind: input.transportKind,
      visibility: input.visibility,
      apiCategory: input.apiCategory,
      httpMethod: input.httpMethod ?? null,
      endpoint: input.endpoint ?? null,
      requestUrl: input.requestUrl ?? null,
      host: input.host ?? null,
      endpointPath: input.endpointPath ?? null,
      operationName: input.operationName ?? null,
      apiVersion: input.apiVersion ?? null,
      purpose: input.purpose,
      startedAt: input.startedAt.toISOString(),
      completedAt: input.completedAt?.toISOString() ?? null,
      durationMs: input.durationMs ?? null,
      httpStatus: input.httpStatus ?? null,
      result: input.result,
      salesforceErrorCode: input.salesforceErrorCode ?? null,
      salesforceErrorMessageSafe: input.salesforceErrorMessageSafe ?? null,
      requestSizeBytes: input.requestSizeBytes?.toString() ?? null,
      responseSizeBytes: input.responseSizeBytes?.toString() ?? null,
      contentType: input.contentType ?? null,
      queryType: input.queryType ?? null,
      soqlStatementSafe: input.soqlStatementSafe ?? null,
      totalSize: input.totalSize ?? null,
      returnedRecords: input.returnedRecords ?? null,
      done: input.done ?? null,
      hasNextRecords: input.hasNextRecords ?? null,
      dmlOperation: input.dmlOperation ?? null,
      objectApiName: input.objectApiName ?? null,
      recordId: input.recordId ?? null,
      requestedFields: input.requestedFields ?? null,
      managedFields: input.managedFields ?? null,
      submittedFields: input.submittedFields ?? null,
      createdAt: TEST_TIME,
    });
    this.salesforceApiCalls.push(record);
    return record;
  }

  private async createAuditPayload(input: AuditPayloadEvidenceCreateInput): Promise<AuditPayloadEvidenceRecord> {
    this.required(this.audits.find((record) => record.id === input.auditId && record.auditKind === 'MCP_TOOL_CALL'), 'Audit call');
    if (input.auditEventId) {
      this.required(this.auditEvents.find((record) => record.id === input.auditEventId && record.auditId === input.auditId), 'Audit event');
    }
    if (input.salesforceApiCallId) {
      this.required(this.salesforceApiCalls.find(
        (record) => record.id === input.salesforceApiCallId && record.auditId === input.auditId,
      ), 'Salesforce API call');
    }
    const encoded = encodeBoundedAuditPayload(input.safePayload);
    const record: AuditPayloadEvidenceRecord = Object.freeze({
      id: String(this.nextAuditDetailId++),
      auditId: input.auditId,
      salesforceApiCallId: input.salesforceApiCallId ?? null,
      auditEventId: input.auditEventId ?? null,
      payloadType: input.payloadType,
      contentType: input.contentType,
      originalSizeBytes: input.originalSizeBytes === undefined || input.originalSizeBytes === null
        ? null
        : String(input.originalSizeBytes),
      storedSizeBytes: encoded.storedSizeBytes,
      truncated: Boolean(input.truncated || encoded.truncated),
      contentSha256: input.contentSha256 ?? encoded.contentSha256,
      safePayload: encoded.safePayload,
      createdAt: TEST_TIME,
    });
    this.auditPayloads.push(record);
    return record;
  }

  private entityId(): string {
    return String(this.nextEntityId++);
  }

  private required<T>(value: T | undefined, name: string): T {
    if (value === undefined) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', `${name} was not found.`);
    return value;
  }

  private assertVersion(actual: string, supplied: string | undefined): void {
    if (actual !== supplied) {
      throw new ControlPlaneError('MCP_ADMIN_CONCURRENT_MODIFICATION', 'Refresh and retry with the current rowVersion.');
    }
  }
}

function makePage<T>(records: readonly T[], options: ListOptions): Page<T> {
  const window = records.slice(options.offset, options.offset + options.limit + 1);
  const hasMore = window.length > options.limit;
  const items = Object.freeze(window.slice(0, options.limit));
  return Object.freeze({
    items,
    limit: options.limit,
    offset: options.offset,
    count: items.length,
    hasMore,
    nextOffset: hasMore ? options.offset + items.length : null,
  });
}

function toPayloadMetadata(record: AuditPayloadEvidenceRecord): AuditPayloadEvidenceSummaryRecord {
  const { safePayload: _safePayload, ...metadata } = record;
  return Object.freeze(metadata);
}

function makeTotalPage<T>(records: readonly T[], options: ListOptions): Page<T> & Readonly<{ total: number }> {
  return Object.freeze({ ...makePage(records, options), total: records.length });
}

function incrementVersion(value: string): string {
  return String(Number(value) + 1);
}

function conflict(): ControlPlaneError {
  return new ControlPlaneError('MCP_CONTROL_PLANE_CONFLICT', 'The in-memory test entity already exists.');
}

/**
 * Mirrors the SQL visibility predicate: `ALL`, or a matching business unit, or an explicit grant.
 *
 * The comparisons are exact and case-sensitive, which is what the MySQL columns do
 * (`utf8mb4_0900_as_cs`), so a test cannot pass here on a near-miss that production rejects.
 */
function matchesScope(
  record: DshStandardScenarioRecord,
  visibility: Readonly<{ businessUnitApi: string | null; platformUserId: string | null }>,
): boolean {
  if (record.scopeMode === 'ALL') return true;
  if (visibility.businessUnitApi !== null && record.businessUnitApis.includes(visibility.businessUnitApi)) return true;
  if (visibility.platformUserId === null) return false;
  return record.allowedPlatformUserIds.includes(visibility.platformUserId);
}

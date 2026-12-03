import { randomUUID } from 'node:crypto';
import {
  dynamicFormsObjectPoliciesSchema,
  fieldApiNameSchema,
  normalizeSalesforceUsername,
  objectApiNameSchema,
  platformUserIdSchema,
  type BusinessUnitRecord,
  type DiagnosticConfigRecord,
  type DmlPolicyRecord,
  type IdentityCredentialRecord,
  type IdentityRouteRecord,
  type ManagedDmlFieldRuleRecord,
  type PlatformUserRecord,
  type RuntimeSettingKey,
  type RuntimeSettingRecord,
  type ToolControlRecord,
  type TotalPage,
} from './contracts.js';
import type {
  AdminIdentityRouteBatchCreateResponse,
  AdminIdentityRouteBatchRow,
  AdminIdentityCredentialSummaryDto,
} from './admin-contracts.js';
import { ControlPlaneError } from './errors.js';
import { IdentityCredentialCipher } from './identity-credential.js';
import type {
  BusinessUnitCreateInput,
  BusinessUnitUpdateInput,
  ControlPlaneRepositories,
  DiagnosticConfigWriteInput,
  DmlPolicyCreateInput,
  DmlPolicyUpdateInput,
  IdentityRouteCreateInput,
  IdentityRouteUpdateInput,
  ManagedDmlFieldRuleCreateInput,
  ManagedDmlFieldRuleUpdateInput,
  PlatformUserCreateInput,
  PlatformUserListOptions,
  PlatformUserUpdateInput,
  ToolControlWriteInput,
} from './repositories.js';
import type { TransactionalControlPlaneStore } from './store.js';

export type ToolEnableDecision = Readonly<{ allowed: boolean; reason?: string }>;
export type IdentityCredentialAccess = Readonly<{
  route: IdentityRouteRecord;
  credential: IdentityCredentialRecord;
  token: string;
}>;
export type IdentityCredentialRead = Readonly<{
  route: IdentityRouteRecord;
  credential: IdentityCredentialRecord | null;
  token: string | null;
}>;
export type IdentityRouteCreation = IdentityCredentialAccess;
export type IdentityCredentialRegenerateInput = Readonly<{
  credentialId: string | null;
  credentialRowVersion: string | null;
  routeRowVersion: string;
}>;

/** DSH-02 bulk import outcome. Per-line failures never abort the rows that did apply. */
export type AdminPlatformUserImportResult = Readonly<{
  created: number;
  updated: number;
  skipped: number;
  errors: readonly Readonly<{ line: number; message: string }>[];
}>;

export class ControlPlaneAdminService {
  public constructor(
    private readonly store: TransactionalControlPlaneStore,
    private readonly canEnableTool: (toolName: string) => ToolEnableDecision,
    private readonly credentialCipher: IdentityCredentialCipher,
  ) {}

  public async createIdentityRoute(input: IdentityRouteCreateInput, actorAdmin: string): Promise<IdentityRouteCreation> {
    return this.store.transaction(async (repositories) => {
      await assertUserDistinctFromDiagnostic(repositories.diagnostic.get(), input.salesforceUsername, input.enabled);
      const created = await repositories.identityRoutes.create(input);
      const generated = this.credentialCipher.generate(created.id);
      const credential = await repositories.identityCredentials.create({
        identityRouteId: created.id,
        credentialType: 'USER_BOUND',
        tokenHash: generated.tokenHash,
        tokenCiphertext: generated.tokenCiphertext,
        tokenLast4: generated.tokenLast4,
        generatedAt: generated.generatedAt,
      });
      await appendAdminAudit(repositories, actorAdmin, 'CREATE_IDENTITY_ROUTE', created.id, {
        platformUserId: created.platformUserId,
        salesforceUsername: created.salesforceUsername,
        enabled: created.enabled,
        canManageDshScenarios: created.canManageDshScenarios,
        credentialCreated: true,
        credentialId: credential.id,
        tokenLast4: credential.tokenLast4,
      }, {
        platformUserId: created.platformUserId,
        salesforceUsername: created.salesforceUsername,
        identityCredentialId: credential.id,
      });
      return Object.freeze({ route: created, credential, token: generated.token });
    });
  }

  /**
   * Batch identity-route creation inside one transaction. Conflicts that are known
   * before any write (in-batch duplicate, existing route, Diagnostic collision) make
   * the whole batch report `{ committed:false }` with per-row errors and zero writes.
   * Every accepted row runs the same single-route flow (create → credential → audit)
   * atomically; a genuine write-phase failure rolls the entire batch back.
   * Credentials are generated per route but plaintext tokens are never returned.
   */
  public async batchCreateIdentityRoutes(
    inputs: readonly IdentityRouteCreateInput[],
    actorAdmin: string,
  ): Promise<AdminIdentityRouteBatchCreateResponse> {
    if (inputs.length === 0) {
      return Object.freeze({ committed: false, createdCount: 0, rows: Object.freeze([]) });
    }
    return this.store.transaction(async (repositories) => {
      const diagnostic = await repositories.diagnostic.get();
      const seen = new Set<string>();
      const preflight = inputs.map((input, index) => Object.freeze({ index, input }));
      const invalid: AdminIdentityRouteBatchRow[] = [];
      for (const { index, input } of preflight) {
        if (seen.has(input.platformUserId)) {
          invalid.push(batchRowConflict(index, input, 'Duplicate platform user in the same batch.'));
          continue;
        }
        seen.add(input.platformUserId);
        if (await repositories.identityRoutes.getByPlatformUserId(input.platformUserId)) {
          invalid.push(batchRowConflict(index, input, 'An identity route already exists for this platform user.'));
          continue;
        }
        if (input.enabled && diagnostic?.enabled
          && normalizeSalesforceUsername(diagnostic.salesforceUsername) === normalizeSalesforceUsername(input.salesforceUsername)) {
          invalid.push(batchRowConflict(index, input, 'Active USER route cannot use the enabled Diagnostic Salesforce username.'));
        }
      }
      if (invalid.length > 0) {
        return Object.freeze({ committed: false, createdCount: 0, rows: Object.freeze(invalid) });
      }
      const rows: AdminIdentityRouteBatchRow[] = [];
      for (const { index, input } of preflight) {
        const created = await repositories.identityRoutes.create(input);
        const generated = this.credentialCipher.generate(created.id);
        const credential = await repositories.identityCredentials.create({
          identityRouteId: created.id,
          credentialType: 'USER_BOUND',
          tokenHash: generated.tokenHash,
          tokenCiphertext: generated.tokenCiphertext,
          tokenLast4: generated.tokenLast4,
          generatedAt: generated.generatedAt,
        });
        await appendAdminAudit(repositories, actorAdmin, 'CREATE_IDENTITY_ROUTE', created.id, {
          platformUserId: created.platformUserId,
          userName: created.userName,
          salesforceUsername: created.salesforceUsername,
          enabled: created.enabled,
          batch: true,
          credentialCreated: true,
          credentialId: credential.id,
          tokenLast4: credential.tokenLast4,
        }, {
          platformUserId: created.platformUserId,
          salesforceUsername: created.salesforceUsername,
          identityCredentialId: credential.id,
        });
        rows.push(Object.freeze({
          index,
          platformUserId: created.platformUserId,
          salesforceUsername: created.salesforceUsername,
          ok: true,
          route: created,
          credential: credentialSummary(credential),
        }));
      }
      return Object.freeze({ committed: true, createdCount: rows.length, rows: Object.freeze(rows) });
    });
  }

  public async updateIdentityRoute(id: string, input: IdentityRouteUpdateInput, actorAdmin: string): Promise<IdentityRouteRecord> {
    return this.store.transaction(async (repositories) => {
      await assertUserDistinctFromDiagnostic(repositories.diagnostic.get(), input.salesforceUsername, input.enabled);
      const current = await repositories.identityRoutes.getById(id);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Identity route was not found.');
      const updated = await repositories.identityRoutes.update(id, input);
      const operation = !current.enabled && updated.enabled
        ? 'ENABLE_IDENTITY_ROUTE'
        : current.enabled && !updated.enabled ? 'DISABLE_IDENTITY_ROUTE' : 'UPDATE_IDENTITY_ROUTE';
      await appendAdminAudit(repositories, actorAdmin, operation, id, {
        platformUserId: updated.platformUserId,
        salesforceUsername: updated.salesforceUsername,
        enabled: updated.enabled,
        // Recorded on every update: granting or revoking the capability must be visible in the
        // audit trail even when nothing else on the route changed.
        canManageDshScenarios: updated.canManageDshScenarios,
        dshScenarioPermissionChanged: current.canManageDshScenarios !== updated.canManageDshScenarios,
        rowVersion: updated.rowVersion,
      }, {
        platformUserId: updated.platformUserId,
        salesforceUsername: updated.salesforceUsername,
      });
      return updated;
    });
  }

  public async disableIdentityRoute(id: string, rowVersion: string, actorAdmin: string): Promise<IdentityRouteRecord> {
    return this.store.transaction(async (repositories) => {
      const updated = await repositories.identityRoutes.disable(id, rowVersion);
      await appendAdminAudit(repositories, actorAdmin, 'DISABLE_IDENTITY_ROUTE', id, {
        platformUserId: updated.platformUserId,
        salesforceUsername: updated.salesforceUsername,
        enabled: false,
        rowVersion: updated.rowVersion,
      }, {
        platformUserId: updated.platformUserId,
        salesforceUsername: updated.salesforceUsername,
      });
      return updated;
    });
  }

  // ── DSH-02: business units ───────────────────────────────────────────────────────────────────

  /**
   * Business units are master data, so every mutation here writes an ADMIN audit row inside the
   * same transaction as the change — the same guarantee the identity routes already carry.
   */
  public async listBusinessUnits(includeDisabled: boolean): Promise<readonly BusinessUnitRecord[]> {
    return this.store.repositories.businessUnits.list(includeDisabled);
  }

  public async createBusinessUnit(input: BusinessUnitCreateInput, actorAdmin: string): Promise<BusinessUnitRecord> {
    return this.store.transaction(async (repositories) => {
      const created = await repositories.businessUnits.create(input);
      await appendAdminAudit(repositories, actorAdmin, 'CREATE_BUSINESS_UNIT', created.id, {
        businessUnitApi: created.businessUnitApi,
        label: created.label,
        enabled: created.enabled,
      });
      return created;
    });
  }

  public async updateBusinessUnit(
    businessUnitApi: string,
    input: BusinessUnitUpdateInput,
    actorAdmin: string,
  ): Promise<BusinessUnitRecord> {
    return this.store.transaction(async (repositories) => {
      const current = await repositories.businessUnits.getByApi(businessUnitApi);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Business unit was not found.');
      const updated = await repositories.businessUnits.update(businessUnitApi, input);
      await appendAdminAudit(repositories, actorAdmin, 'UPDATE_BUSINESS_UNIT', updated.id, {
        businessUnitApi: updated.businessUnitApi,
        label: updated.label,
        enabled: updated.enabled,
        labelChanged: current.label !== updated.label,
        enabledChanged: current.enabled !== updated.enabled,
        rowVersion: updated.rowVersion,
      });
      return updated;
    });
  }

  /**
   * A physical delete, refused while anything still points at the unit.
   *
   * Disabling is deliberately *not* an equivalent operation: a disabled unit stops appearing in
   * pickers but keeps resolving for the scenarios already granted to it. Reporting the reference
   * counts is what lets an operator reassign them instead of discovering the constraint at the SQL
   * layer.
   */
  public async deleteBusinessUnit(businessUnitApi: string, rowVersion: string, actorAdmin: string): Promise<void> {
    return this.store.transaction(async (repositories) => {
      const current = await repositories.businessUnits.getByApi(businessUnitApi);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Business unit was not found.');
      const [scenarioCount, userCount] = await Promise.all([
        repositories.businessUnits.countScenarioReferences(businessUnitApi),
        repositories.businessUnits.countUserReferences(businessUnitApi),
      ]);
      if (scenarioCount > 0 || userCount > 0) {
        throw new ControlPlaneError(
          'MCP_CONTROL_PLANE_CONFLICT',
          `This business unit is still referenced by ${scenarioCount} scenario(s) and ${userCount} platform user(s). Reassign them, or disable the unit instead of deleting it.`,
        );
      }
      await repositories.businessUnits.delete(businessUnitApi, rowVersion);
      await appendAdminAudit(repositories, actorAdmin, 'DELETE_BUSINESS_UNIT', current.id, {
        businessUnitApi,
        label: current.label,
      });
    });
  }

  // ── DSH-02: platform users ──────────────────────────────────────────────────────────────────

  public async listPlatformUsers(options: PlatformUserListOptions): Promise<TotalPage<PlatformUserRecord>> {
    return this.store.repositories.platformUsers.list(options);
  }

  public async createPlatformUser(input: PlatformUserCreateInput, actorAdmin: string): Promise<PlatformUserRecord> {
    return this.store.transaction(async (repositories) => {
      await assertBusinessUnitExists(repositories, input.businessUnitApi);
      const created = await repositories.platformUsers.create(input);
      await appendAdminAudit(repositories, actorAdmin, 'CREATE_PLATFORM_USER', created.id, {
        platformUserId: created.platformUserId,
        userName: created.userName,
        businessUnitApi: created.businessUnitApi,
        enabled: created.enabled,
        source: created.source,
      }, { platformUserId: created.platformUserId });
      return created;
    });
  }

  public async updatePlatformUser(
    platformUserId: string,
    input: PlatformUserUpdateInput,
    actorAdmin: string,
  ): Promise<PlatformUserRecord> {
    return this.store.transaction(async (repositories) => {
      const current = await repositories.platformUsers.getByPlatformUserId(platformUserId);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Platform user was not found.');
      await assertBusinessUnitExists(repositories, input.businessUnitApi);
      const updated = await repositories.platformUsers.update(platformUserId, input);
      await appendAdminAudit(repositories, actorAdmin, 'UPDATE_PLATFORM_USER', updated.id, {
        platformUserId: updated.platformUserId,
        userName: updated.userName,
        businessUnitApi: updated.businessUnitApi,
        enabled: updated.enabled,
        businessUnitChanged: current.businessUnitApi !== updated.businessUnitApi,
        enabledChanged: current.enabled !== updated.enabled,
        rowVersion: updated.rowVersion,
      }, { platformUserId: updated.platformUserId });
      return updated;
    });
  }

  /**
   * Removes the profile, never the person's Salesforce binding.
   *
   * An allow-list grant that names this user is left alone on purpose: the visibility check compares
   * the authenticated platform user id directly, so the grant keeps working, while the user falls
   * back to "always-visible scenarios only" until a profile is created again.
   */
  public async deletePlatformUser(platformUserId: string, rowVersion: string, actorAdmin: string): Promise<void> {
    return this.store.transaction(async (repositories) => {
      const current = await repositories.platformUsers.getByPlatformUserId(platformUserId);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Platform user was not found.');
      await repositories.platformUsers.delete(platformUserId, rowVersion);
      await appendAdminAudit(repositories, actorAdmin, 'DELETE_PLATFORM_USER', current.id, {
        platformUserId,
        userName: current.userName,
        businessUnitApi: current.businessUnitApi,
      }, { platformUserId });
    });
  }

  /**
   * `platformUserId,userName,businessUnitApi` per line, pasted from a spreadsheet.
   *
   * Existing users are updated (a re-import is how a business unit gets corrected in bulk), new ones
   * are created. One bad line never blocks the rest: the result reports exactly which lines were
   * rejected and why, which is what an operator needs to fix their sheet and retry.
   */
  public async importPlatformUsers(
    csv: string,
    actorAdmin: string,
  ): Promise<AdminPlatformUserImportResult> {
    const parsed = parsePlatformUserCsv(csv);
    return this.store.transaction(async (repositories) => {
      const known = new Map<string, PlatformUserRecord>();
      let offset = 0;
      for (;;) {
        const page = await repositories.platformUsers.list({ limit: 100, offset, includeDisabled: true });
        for (const item of page.items) known.set(item.platformUserId, item);
        if (!page.hasMore) break;
        offset += page.items.length;
      }
      const requestedUnits = [...new Set(parsed.rows
        .map((row) => row.businessUnitApi)
        .filter((api): api is string => api !== null))];
      const existingUnits = new Set(await repositories.businessUnits.findExistingApis(requestedUnits));

      const errors: { line: number; message: string }[] = [...parsed.errors];
      let created = 0;
      let updated = 0;
      for (const row of parsed.rows) {
        if (row.businessUnitApi !== null && !existingUnits.has(row.businessUnitApi)) {
          errors.push({ line: row.line, message: `Unknown business unit ${row.businessUnitApi}.` });
          continue;
        }
        const current = known.get(row.platformUserId);
        if (current) {
          const next = await repositories.platformUsers.update(row.platformUserId, {
            userName: row.userName,
            businessUnitApi: row.businessUnitApi,
            enabled: current.enabled,
            remark: current.remark,
            rowVersion: current.rowVersion,
          });
          known.set(next.platformUserId, next);
          updated += 1;
        } else {
          const next = await repositories.platformUsers.create({
            platformUserId: row.platformUserId,
            userName: row.userName,
            businessUnitApi: row.businessUnitApi,
            enabled: true,
            source: 'MANUAL',
            remark: null,
          });
          known.set(next.platformUserId, next);
          created += 1;
        }
      }
      if (created > 0 || updated > 0) {
        await appendAdminAudit(repositories, actorAdmin, 'IMPORT_PLATFORM_USERS', 'bulk', {
          created,
          updated,
          rejected: errors.length,
        });
      }
      return Object.freeze({ created, updated, skipped: errors.length, errors: Object.freeze(errors) });
    });
  }

  public async readIdentityCredential(identityRouteId: string): Promise<IdentityCredentialRead> {
    return this.store.transaction(async (repositories) => {
      const route = await repositories.identityRoutes.getById(identityRouteId);
      if (!route) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Identity route was not found.');
      const credential = await repositories.identityCredentials.getActiveByRouteId(identityRouteId);
      if (!credential) return Object.freeze({ route, credential: null, token: null });
      return Object.freeze({ route, credential, token: this.credentialCipher.decrypt(credential) });
    });
  }

  public async regenerateIdentityCredential(
    identityRouteId: string,
    input: IdentityCredentialRegenerateInput,
    actorAdmin: string,
  ): Promise<IdentityCredentialAccess> {
    return this.store.transaction(async (repositories) => {
      const route = await repositories.identityRoutes.getById(identityRouteId);
      if (!route) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Identity route was not found.');
      assertVersion(route.rowVersion, input.routeRowVersion);
      const current = await repositories.identityCredentials.getActiveByRouteId(identityRouteId);
      if (current) {
        if (input.credentialId !== current.id || input.credentialRowVersion !== current.rowVersion) {
          throw concurrentModification();
        }
        await repositories.identityCredentials.revoke(current.id, current.rowVersion, new Date());
      } else if (input.credentialId !== null || input.credentialRowVersion !== null) {
        throw concurrentModification();
      }
      const generated = this.credentialCipher.generate(identityRouteId);
      const credential = await repositories.identityCredentials.create({
        identityRouteId,
        credentialType: 'USER_BOUND',
        tokenHash: generated.tokenHash,
        tokenCiphertext: generated.tokenCiphertext,
        tokenLast4: generated.tokenLast4,
        generatedAt: generated.generatedAt,
      });
      await appendAdminAudit(repositories, actorAdmin, 'REGENERATE_USER_BOUND_CREDENTIAL', identityRouteId, {
        routeId: identityRouteId,
        previousCredentialId: current?.id ?? null,
        credentialId: credential.id,
        tokenLast4: credential.tokenLast4,
      }, {
        platformUserId: route.platformUserId,
        salesforceUsername: route.salesforceUsername,
        identityCredentialId: credential.id,
      });
      return Object.freeze({ route, credential, token: generated.token });
    });
  }

  public async deleteIdentityRoute(id: string, rowVersion: string, actorAdmin: string): Promise<void> {
    await this.store.transaction(async (repositories) => {
      const route = await repositories.identityRoutes.getById(id);
      if (!route) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Identity route was not found.');
      assertVersion(route.rowVersion, rowVersion);
      if (route.enabled) {
        throw new ControlPlaneError(
          'MCP_IDENTITY_ROUTE_DELETE_REQUIRES_DISABLED',
          'Identity route must be disabled before permanent deletion.',
        );
      }
      const credentials = await repositories.identityCredentials.listByRouteId(id);
      const active = credentials.find((credential) => credential.status === 'ACTIVE');
      if (active) await repositories.identityCredentials.revoke(active.id, active.rowVersion, new Date());
      await repositories.identityCredentials.deleteByRouteId(id);
      await repositories.identityRoutes.delete(id, rowVersion);
      await appendAdminAudit(repositories, actorAdmin, 'DELETE_IDENTITY_ROUTE', id, {
        routeId: id,
        platformUserId: route.platformUserId,
        salesforceUsername: route.salesforceUsername,
        credentialIds: credentials.map((credential) => credential.id),
      }, {
        platformUserId: route.platformUserId,
        salesforceUsername: route.salesforceUsername,
        ...(active ? { identityCredentialId: active.id } : {}),
      });
    });
  }

  public async updateTool(toolName: string, input: ToolControlWriteInput, actorAdmin: string): Promise<ToolControlRecord> {
    if (input.enabled) {
      const decision = this.canEnableTool(toolName);
      if (!decision.allowed) {
        throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', decision.reason ?? `Tool ${toolName} cannot be enabled.`);
      }
    }
    return this.store.transaction(async (repositories) => {
      const existing = await repositories.tools.getByName(toolName);
      if (existing && !input.rowVersion) {
        throw new ControlPlaneError(
          'MCP_ADMIN_CONCURRENT_MODIFICATION',
          'The Tool control now exists. Refresh and retry with its current rowVersion.',
        );
      }
      const updated = existing
        ? await repositories.tools.update(toolName, input)
        : await repositories.tools.createIfAbsent(toolName, input.enabled, input.remark);
      await appendAdminAudit(repositories, actorAdmin, 'UPDATE_TOOL_CONTROL', updated.id, {
        toolName,
        enabled: updated.enabled,
        rowVersion: updated.rowVersion,
      });
      return updated;
    });
  }

  public async createDmlPolicy(input: DmlPolicyCreateInput, actorAdmin: string): Promise<DmlPolicyRecord> {
    assertMeaningfulDml(input);
    return this.store.transaction(async (repositories) => {
      const created = await repositories.dmlPolicies.create(input);
      await appendAdminAudit(repositories, actorAdmin, 'CREATE_DML_POLICY', created.id, safeDmlSummary(created));
      return created;
    });
  }

  public async updateDmlPolicy(id: string, input: DmlPolicyUpdateInput, actorAdmin: string): Promise<DmlPolicyRecord> {
    assertMeaningfulDml(input);
    return this.store.transaction(async (repositories) => {
      if (input.enabled) {
        const enabledRules = await repositories.managedDmlFieldRules.listEnabledByDmlPolicyIds([id]);
        for (const rule of enabledRules) assertManagedRuleOperations(input, rule);
      }
      const updated = await repositories.dmlPolicies.update(id, input);
      await appendAdminAudit(repositories, actorAdmin, 'UPDATE_DML_POLICY', id, safeDmlSummary(updated));
      return updated;
    });
  }

  public async disableDmlPolicy(id: string, rowVersion: string, actorAdmin: string): Promise<DmlPolicyRecord> {
    return this.store.transaction(async (repositories) => {
      const updated = await repositories.dmlPolicies.disable(id, rowVersion);
      await appendAdminAudit(repositories, actorAdmin, 'DISABLE_DML_POLICY', id, safeDmlSummary(updated));
      return updated;
    });
  }

  public async createManagedDmlFieldRule(
    dmlPolicyId: string,
    input: Omit<ManagedDmlFieldRuleCreateInput, 'dmlPolicyId'>,
    actorAdmin: string,
  ): Promise<ManagedDmlFieldRuleRecord> {
    return this.store.transaction(async (repositories) => {
        const policy = await repositories.dmlPolicies.getById(dmlPolicyId);
        if (!policy) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'DML policy was not found.');
        assertManagedDmlFieldRule(input);
        assertManagedRuleOperations(policy, input);
        await assertManagedTargetIsUnique(repositories, dmlPolicyId, input.targetFieldApiName);
        const created = await repositories.managedDmlFieldRules.create({ ...input, dmlPolicyId });
      await appendAdminAudit(
        repositories,
        actorAdmin,
        'CREATE_DML_MANAGED_FIELD_RULE',
        created.id,
        safeManagedDmlFieldSummary(created, policy.objectApiName),
      );
      return created;
    });
  }

  public async updateManagedDmlFieldRule(
    dmlPolicyId: string,
    id: string,
    input: ManagedDmlFieldRuleUpdateInput,
    actorAdmin: string,
  ): Promise<ManagedDmlFieldRuleRecord> {
    return this.store.transaction(async (repositories) => {
      const [policy, current] = await Promise.all([
        repositories.dmlPolicies.getById(dmlPolicyId),
        repositories.managedDmlFieldRules.getById(id),
      ]);
      if (!policy || !current || current.dmlPolicyId !== dmlPolicyId) {
        throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Managed DML field rule was not found for this policy.');
        }
        assertManagedDmlFieldRule(input);
        assertManagedRuleOperations(policy, input);
        await assertManagedTargetIsUnique(repositories, dmlPolicyId, input.targetFieldApiName, id);
        const updated = await repositories.managedDmlFieldRules.update(id, input);
      await appendAdminAudit(
        repositories,
        actorAdmin,
        'UPDATE_DML_MANAGED_FIELD_RULE',
        id,
        safeManagedDmlFieldSummary(updated, policy.objectApiName),
      );
      return updated;
    });
  }

  public async disableManagedDmlFieldRule(
    dmlPolicyId: string,
    id: string,
    rowVersion: string,
    actorAdmin: string,
  ): Promise<ManagedDmlFieldRuleRecord> {
    return this.store.transaction(async (repositories) => {
      const [policy, current] = await Promise.all([
        repositories.dmlPolicies.getById(dmlPolicyId),
        repositories.managedDmlFieldRules.getById(id),
      ]);
      if (!policy || !current || current.dmlPolicyId !== dmlPolicyId) {
        throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Managed DML field rule was not found for this policy.');
      }
      const updated = await repositories.managedDmlFieldRules.disable(id, rowVersion);
      await appendAdminAudit(
        repositories,
        actorAdmin,
        'DISABLE_DML_MANAGED_FIELD_RULE',
        id,
        safeManagedDmlFieldSummary(updated, policy.objectApiName),
      );
      return updated;
    });
  }

  public async deleteManagedDmlFieldRule(
    dmlPolicyId: string,
    id: string,
    rowVersion: string,
    actorAdmin: string,
  ): Promise<void> {
    await this.store.transaction(async (repositories) => {
      const [policy, current] = await Promise.all([
        repositories.dmlPolicies.getById(dmlPolicyId),
        repositories.managedDmlFieldRules.getById(id),
      ]);
      if (!policy || !current || current.dmlPolicyId !== dmlPolicyId) {
        throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Managed DML field rule was not found for this policy.');
      }
      if (current.enabled) {
        throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Disable the managed field rule before permanent deletion.');
      }
      await repositories.managedDmlFieldRules.delete(id, rowVersion);
      await appendAdminAudit(
        repositories,
        actorAdmin,
        'DELETE_DML_MANAGED_FIELD_RULE',
        id,
        safeManagedDmlFieldSummary(current, policy.objectApiName),
      );
    });
  }

  public async updateDiagnostic(input: DiagnosticConfigWriteInput, actorAdmin: string): Promise<DiagnosticConfigRecord> {
    if (Boolean(input.testMetadataType) !== Boolean(input.testMetadataFullName)) {
      throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Diagnostic metadata type and fullName must both be supplied or both omitted.');
    }
    return this.store.transaction(async (repositories) => {
      if (input.enabled) {
        const active = await repositories.identityRoutes.listActiveSalesforceUsernames();
        if (active.some((username) => normalizeSalesforceUsername(username) === normalizeSalesforceUsername(input.salesforceUsername))) {
          throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFLICT', 'Diagnostic Salesforce username must differ from every active USER route.');
        }
      }
      const updated = await repositories.diagnostic.upsert(input);
      await appendAdminAudit(repositories, actorAdmin, 'UPDATE_DIAGNOSTIC_CONFIG', updated.id, {
        salesforceUsername: updated.salesforceUsername,
        enabled: updated.enabled,
        testMetadataType: updated.testMetadataType,
        testMetadataFullName: updated.testMetadataFullName,
        rowVersion: updated.rowVersion,
      });
      return updated;
    });
  }

  public async recordDiagnosticVerification(
    input: Readonly<{
      rowVersion: string;
      status: 'PASS' | 'FAIL' | 'NOT_TESTED';
      errorCode: string | null;
      errorMessageSafe: string | null;
      evidenceSummary: unknown;
    }>,
    actorAdmin: string,
  ): Promise<DiagnosticConfigRecord> {
    return this.store.transaction(async (repositories) => {
      const updated = await repositories.diagnostic.recordVerification(input);
      await appendAdminAudit(repositories, actorAdmin, 'VERIFY_DIAGNOSTIC_CONFIG', updated.id, {
        verificationStatus: input.status,
        errorCode: input.errorCode,
        evidence: input.evidenceSummary,
        rowVersion: updated.rowVersion,
      });
      return updated;
    });
  }

  public async updateRuntimeSetting(
    key: RuntimeSettingKey,
    value: unknown,
    rowVersion: string | undefined,
    actorAdmin: string,
  ): Promise<RuntimeSettingRecord> {
    assertRuntimeSettingValue(key, value);
    return this.store.transaction(async (repositories) => {
      const updated = await repositories.runtimeSettings.upsert(key, value, rowVersion);
      await appendAdminAudit(repositories, actorAdmin, 'UPDATE_RUNTIME_SETTING', key, {
        settingKey: key,
        settingValue: value,
        rowVersion: updated.rowVersion,
      });
      return updated;
    });
  }
}

async function assertUserDistinctFromDiagnostic(
  diagnosticPromise: Promise<DiagnosticConfigRecord | undefined>,
  username: string,
  enabled: boolean,
): Promise<void> {
  if (!enabled) return;
  const diagnostic = await diagnosticPromise;
  if (diagnostic?.enabled && normalizeSalesforceUsername(diagnostic.salesforceUsername) === normalizeSalesforceUsername(username)) {
    throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFLICT', 'Active USER route cannot use the enabled Diagnostic Salesforce username.');
  }
}

async function assertBusinessUnitExists(
  repositories: ControlPlaneRepositories,
  businessUnitApi: string | null,
): Promise<void> {
  if (businessUnitApi === null) return;
  const existing = await repositories.businessUnits.findExistingApis([businessUnitApi]);
  if (existing.length === 0) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      `Unknown business unit ${businessUnitApi}. Create it in 事业体管理 before assigning users to it.`,
    );
  }
}

type ParsedPlatformUserRow = Readonly<{
  line: number;
  platformUserId: string;
  userName: string;
  businessUnitApi: string | null;
}>;

/**
 * Parses the pasted import block.
 *
 * Tolerant where it can be and explicit where it must be: blank lines, `#` comments and a header row
 * are skipped so a pasted spreadsheet selection works as-is; anything else that cannot become a
 * profile becomes a numbered error instead of being silently dropped. A duplicate id within the same
 * paste is an error too — applying both lines would make the second one silently win.
 */
function parsePlatformUserCsv(csv: string): Readonly<{
  rows: readonly ParsedPlatformUserRow[];
  errors: readonly Readonly<{ line: number; message: string }>[];
}> {
  const rows: ParsedPlatformUserRow[] = [];
  const errors: { line: number; message: string }[] = [];
  const seen = new Set<string>();
  csv.split(/\r?\n/u).forEach((raw, index) => {
    const line = index + 1;
    const text = raw.trim();
    if (text.length === 0 || text.startsWith('#')) return;
    const cells = text.split(',').map((cell) => cell.trim());
    if (line === 1 && /^(platformuserid|platform_user_id|工号|平台用户编号)$/iu.test(cells[0] ?? '')) return;
    const [platformUserId, userName, businessUnitApi] = cells;
    const idCheck = platformUserIdSchema.safeParse(platformUserId ?? '');
    if (!idCheck.success) {
      errors.push({ line, message: 'Column 1 must be a platform user id of 1-128 characters.' });
      return;
    }
    if (!userName) {
      errors.push({ line, message: 'Column 2 (user name) is required.' });
      return;
    }
    if (userName.length > 128) {
      errors.push({ line, message: 'Column 2 (user name) must be at most 128 characters.' });
      return;
    }
    if (seen.has(idCheck.data)) {
      errors.push({ line, message: `Duplicate platform user id ${idCheck.data} in this import.` });
      return;
    }
    seen.add(idCheck.data);
    const unit = businessUnitApi && businessUnitApi.length > 0 ? businessUnitApi : null;
    if (unit !== null && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u.test(unit)) {
      errors.push({ line, message: 'Column 3 (business unit API) is not a valid code.' });
      return;
    }
    rows.push(Object.freeze({ line, platformUserId: idCheck.data, userName, businessUnitApi: unit }));
  });
  return Object.freeze({ rows: Object.freeze(rows), errors: Object.freeze(errors) });
}

async function appendAdminAudit(
  repositories: ControlPlaneRepositories,
  actorAdmin: string,
  operation: string,
  recordId: string,
  summary: unknown,
  context: Readonly<{
    platformUserId?: string;
    salesforceUsername?: string;
    identityCredentialId?: string;
  }> = {},
): Promise<void> {
  try {
    await repositories.audits.append({
      occurredAt: new Date(),
      correlationId: randomUUID(),
      channel: 'ADMIN',
      actorAdmin,
      ...(context.platformUserId ? { platformUserId: context.platformUserId } : {}),
      ...(context.salesforceUsername ? { salesforceUsername: context.salesforceUsername } : {}),
      ...(context.identityCredentialId ? { identityCredentialId: context.identityCredentialId } : {}),
      operation,
      recordId,
      result: 'PASS',
      outcome: 'SUCCESS',
      requestSummary: summary,
    });
  } catch (error) {
    throw new ControlPlaneError(
      'MCP_ADMIN_AUDIT_FAILED',
      'The configuration change was rolled back because its Admin audit record could not be persisted.',
      { cause: error },
    );
  }
}

function assertVersion(actual: string, expected: string): void {
  if (actual !== expected) throw concurrentModification();
}

function batchRowConflict(index: number, input: IdentityRouteCreateInput, message: string): AdminIdentityRouteBatchRow {
  return Object.freeze({
    index,
    platformUserId: input.platformUserId,
    salesforceUsername: input.salesforceUsername,
    ok: false,
    error: Object.freeze({ code: 'MCP_CONTROL_PLANE_CONFLICT', message }),
  });
}

function credentialSummary(credential: IdentityCredentialRecord): AdminIdentityCredentialSummaryDto {
  return Object.freeze({
    id: credential.id,
    status: credential.status,
    tokenLast4: credential.tokenLast4,
    generatedAt: credential.generatedAt,
    lastUsedAt: credential.lastUsedAt,
    rowVersion: credential.rowVersion,
  });
}

function concurrentModification(): ControlPlaneError {
  return new ControlPlaneError(
    'MCP_ADMIN_CONCURRENT_MODIFICATION',
    'The configuration changed since it was loaded. Refresh and retry with the current rowVersion.',
  );
}

function assertMeaningfulDml(input: Pick<DmlPolicyCreateInput, 'allowCreate' | 'allowUpdate' | 'attachmentEnabled' | 'enabled'>): void {
  if (input.enabled && !input.allowCreate && !input.allowUpdate && !input.attachmentEnabled) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'An enabled DML policy must allow CREATE, UPDATE, attachment upload, or a combination.');
  }
}

function safeDmlSummary(record: DmlPolicyRecord): unknown {
  return {
    objectApiName: record.objectApiName,
    allowCreate: record.allowCreate,
    allowUpdate: record.allowUpdate,
    attachmentEnabled: record.attachmentEnabled,
    enabled: record.enabled,
    rowVersion: record.rowVersion,
  };
}

function assertManagedDmlFieldRule(
  input: Pick<ManagedDmlFieldRuleCreateInput,
    | 'targetFieldApiName'
    | 'strategy'
    | 'applyOnCreate'
    | 'applyOnUpdate'
    | 'lookupObjectApiName'
    | 'lookupMatchFieldApiName'>,
): void {
  if (!fieldApiNameSchema.safeParse(input.targetFieldApiName).success) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Managed target field API name is invalid.');
  }
  if (!input.applyOnCreate && !input.applyOnUpdate) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'A managed field rule must apply on CREATE, UPDATE, or both.');
  }
  if (input.strategy === 'PLATFORM_USER_LOOKUP' || input.strategy === 'PLATFORM_USER_LOOKUP_FALLBACK') {
    if (input.strategy === 'PLATFORM_USER_LOOKUP_FALLBACK' && (!input.applyOnCreate || input.applyOnUpdate)) {
      throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Platform-user lookup fallback rules apply on CREATE only.');
    }
    if (!input.lookupObjectApiName || !objectApiNameSchema.safeParse(input.lookupObjectApiName).success
      || !input.lookupMatchFieldApiName || !fieldApiNameSchema.safeParse(input.lookupMatchFieldApiName).success) {
      throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Platform-user lookup rules require valid lookup object and match field API names.');
    }
    return;
  }
  if (!input.applyOnCreate || input.applyOnUpdate || input.lookupObjectApiName !== null || input.lookupMatchFieldApiName !== null) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'AI-created marker rules apply on CREATE only and do not accept lookup configuration.');
  }
}

function assertManagedRuleOperations(
  policy: Pick<DmlPolicyRecord, 'allowCreate' | 'allowUpdate'>,
  rule: Pick<ManagedDmlFieldRuleCreateInput, 'applyOnCreate' | 'applyOnUpdate'>,
): void {
  if ((rule.applyOnCreate && !policy.allowCreate) || (rule.applyOnUpdate && !policy.allowUpdate)) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Managed field rule operations must be enabled by the parent DML policy.');
  }
}

async function assertManagedTargetIsUnique(
  repositories: ControlPlaneRepositories,
  dmlPolicyId: string,
  targetFieldApiName: string,
  excludedRuleId?: string,
): Promise<void> {
  const normalizedTarget = targetFieldApiName.toLocaleLowerCase('en-US');
  let offset = 0;
  do {
    const page = await repositories.managedDmlFieldRules.listByDmlPolicyId(dmlPolicyId, { limit: 100, offset });
    if (page.items.some((rule) => rule.id !== excludedRuleId
      && rule.targetFieldApiName.toLocaleLowerCase('en-US') === normalizedTarget)) {
      throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFLICT', '该字段已配置 MCP 托管规则。');
    }
    if (!page.hasMore || page.nextOffset === null) return;
    offset = page.nextOffset;
  } while (true);
}

function safeManagedDmlFieldSummary(record: ManagedDmlFieldRuleRecord, objectApiName: string): unknown {
  return {
    objectApiName,
    targetFieldApiName: record.targetFieldApiName,
    strategy: record.strategy,
    applyOnCreate: record.applyOnCreate,
    applyOnUpdate: record.applyOnUpdate,
    enabled: record.enabled,
    rowVersion: record.rowVersion,
  };
}

function assertRuntimeSettingValue(key: RuntimeSettingKey, value: unknown): void {
  if (key === 'dynamicFormsObjectPolicies' && !dynamicFormsObjectPoliciesSchema.safeParse(value).success) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Dynamic Forms policy must name unique objects and OFF/SHADOW/ENFORCE modes.');
  }
  if (key === 'integrationDefaultSalesforceAppDeveloperName' && value !== null
    && (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,254}$/u.test(value))) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Default Salesforce App must be an exact developer name or null.');
  }
  if (key === 'auditRetentionDays' && (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 3650)) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'auditRetentionDays must be an integer from 1 to 3650.');
  }
  if (key === 'adminDefaultPageSize' && (!Number.isInteger(value) || Number(value) < 10 || Number(value) > 100)) {
    throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'adminDefaultPageSize must be an integer from 10 to 100.');
  }
}

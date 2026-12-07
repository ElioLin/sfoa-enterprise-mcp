import { createHash, randomUUID } from 'node:crypto';
import {
  DSH_SCENARIO_SOURCE_TYPE,
  dshScenarioDownloadPath,
  type DshScenarioAttachmentMeta,
  type DshScenarioFileContentRecord,
  type DshScenarioScopeMode,
  type DshScenarioStatus,
  type DshStandardScenarioRecord,
} from './contracts.js';
import {
  DSH_BUSINESS_SYSTEM_MAX_LENGTH,
  DSH_SCENARIO_DEFAULT_BUSINESS_SYSTEM,
  DSH_SCENARIO_SCOPE_UNIT_LIMIT,
  DSH_SCENARIO_SCOPE_USER_LIMIT,
  dshBusinessSystemSchema,
  normalizeDshSelfRegisteredUserName,
  readDshBusinessSystem,
  readDshPayloadBusinessSystem,
  type DshSelfRegistrationOutcome,
} from './dsh-scenario-contracts.js';
import { ControlPlaneError } from './errors.js';
import type {
  AuditRepository,
  ControlPlaneRepositories,
  DshScenarioScopeInput,
  DshScenarioVisibilityFilter,
} from './repositories.js';
import type { TransactionalControlPlaneStore } from './store.js';

/**
 * DSH Standard Scenarios domain service (DSH-01).
 *
 * Everything the DSH client plugin depends on is decided here, once:
 *
 * - **Version ownership.** `version` and `revision` are server state. A client may send them and
 *   they are ignored; every accepted edit derives the next pair from the row read under a lock.
 *   `version` bumps its patch segment (`1.0.2` -> `1.0.3`), `revision` increments by one. The two
 *   always move together on an edit, so the plugin can compare either.
 * - **Standard-scenario markers.** `scenarioPayload.sourceType` is forced to `COMPANY_STANDARD`
 *   and `readonlyForNormalUser` to `true` on create and on every edit. A normal user cannot turn
 *   a published standard into a locally editable one by sending a different payload.
 * - **Business system (DSH-01.1).** Read in the documented order — top-level field, then
 *   `scenarioPayload.businessSystem`, then `CRM` — and written back as the same value in both
 *   places, because the column is what the operator can filter on and the payload copy is what the
 *   plugin's `pick()` reads first. Adding this field never moved a `version` or a `revision`.
 * - **Soft delete.** `DELETE` writes the `DELETED` tombstone and bumps `revision` (no version
 *   bump: a tombstone is not a new edition), then removes the attachment bytes. The scenario row
 *   stays so `deletedScenarioIds` can tell the plugin what to uninstall.
 * - **Audit.** Every mutation appends one `ADMIN_ACTION` row inside the same transaction as the
 *   data change, so a scenario can never change without a durable record of who changed it.
 */

/** Bounded so a pathological payload cannot turn one scenario row into a multi-megabyte document. */
export const DSH_SCENARIO_PAYLOAD_MAX_BYTES = 262_144;
export const DSH_SCENARIO_MAX_ATTACHMENTS = 20;
export const DSH_SCENARIO_DEFAULT_CATEGORY = '通用场景';
/** MySQL `file_size` is INT UNSIGNED and the HTTP route enforces its own smaller bound first. */
export const DSH_SCENARIO_ATTACHMENT_HARD_MAX_BYTES = 33_554_432;

const VERSION_PATTERN = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/u;

export type DshScenarioActor = Readonly<{
  /** Platform user id that owns the change; `null` only for an Admin Console session. */
  platformUserId: string | null;
  /** CRM (Salesforce) username bound to that platform user, when a route exists. */
  crmUsername: string | null;
  /** Admin Console account name, when the change came from an authenticated Admin session. */
  adminUsername: string | null;
}>;

/**
 * A visibility scope as the caller expresses it (DSH-02).
 *
 * Every field is optional and means "keep what is already there" when omitted, which is what makes
 * a 1.16.1 plugin's `PUT` safe: it has no scope field at all, so an operator's restriction survives
 * an unrelated edit. `ALL` explicitly clears both grant lists.
 */
export type DshScenarioScopeRequest = Readonly<{
  scopeMode?: DshScenarioScopeMode;
  businessUnitApis?: readonly string[];
  allowedPlatformUserIds?: readonly string[];
}>;

const ALL_SCOPE: DshScenarioScopeInput = Object.freeze({
  scopeMode: 'ALL',
  businessUnitApis: Object.freeze([]),
  allowedPlatformUserIds: Object.freeze([]),
});

export function allDshScenarioScope(): DshScenarioScopeInput {
  return ALL_SCOPE;
}

/**
 * The visibility rule, as one pure function so the list query, the attachment download and the
 * Admin Console all answer the same question the same way.
 *
 * `ALL` short-circuits. Otherwise the caller matches if their business unit is granted or their
 * platform user id is on the allow-list — a union, never a subtraction: there is no deny-list, so a
 * caller who matches nothing simply does not see the scenario.
 */
export function isDshScenarioVisibleTo(
  scenario: Pick<DshStandardScenarioRecord, 'scopeMode' | 'businessUnitApis' | 'allowedPlatformUserIds'>,
  viewer: Readonly<{ businessUnitApi: string | null; platformUserId: string | null }>,
): boolean {
  if (scenario.scopeMode === 'ALL') return true;
  if (viewer.businessUnitApi !== null && scenario.businessUnitApis.includes(viewer.businessUnitApi)) return true;
  if (viewer.platformUserId === null) return false;
  return scenario.allowedPlatformUserIds.includes(viewer.platformUserId);
}

/** A business unit as the plugin's "which unit is this scenario for" picker needs it. */
export type DshBusinessUnitOption = Readonly<{ api: string; label: string }>;

/**
 * A registered person as the plugin's "name someone individually" picker needs them.
 * Only the stable identifier is written into the grant; name and business unit are display
 * context so an operator does not paste an id they cannot recognise.
 */
export type DshPlatformUserOption = Readonly<{
  platformUserId: string;
  userName: string;
  businessUnitApi: string | null;
  businessUnitLabel: string | null;
}>;

/**
 * Resolves a request scope against the scope already stored.
 *
 * Omitting the whole block keeps the current scope. Omitting one list while naming the other keeps
 * the stored list, so a caller can add one person without having to echo the business units back.
 * `ALL` discards both lists rather than storing them invisibly: a grant nobody can see is a grant
 * nobody remembers approving.
 */
export function normalizeDshScenarioScope(
  request: DshScenarioScopeRequest | undefined,
  current: DshScenarioScopeInput = ALL_SCOPE,
): DshScenarioScopeInput {
  if (request === undefined) return current;
  const scopeMode = request.scopeMode ?? current.scopeMode;
  if (scopeMode === 'ALL') return ALL_SCOPE;
  const businessUnitApis = normalizeScopeList(
    request.businessUnitApis ?? current.businessUnitApis,
    DSH_SCENARIO_SCOPE_UNIT_LIMIT,
    'businessUnitApis',
  );
  const allowedPlatformUserIds = normalizeScopeList(
    request.allowedPlatformUserIds ?? current.allowedPlatformUserIds,
    DSH_SCENARIO_SCOPE_USER_LIMIT,
    'allowedPlatformUserIds',
  );
  if (businessUnitApis.length === 0 && allowedPlatformUserIds.length === 0) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      'A RESTRICTED scenario must grant at least one business unit or one platform user.',
    );
  }
  return Object.freeze({
    scopeMode: 'RESTRICTED' as const,
    businessUnitApis,
    allowedPlatformUserIds,
  });
}

function normalizeScopeList(values: readonly string[], limit: number, field: string): readonly string[] {
  const unique = [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))];
  if (unique.length > limit) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      `${field} accepts at most ${limit} entries.`,
    );
  }
  return Object.freeze(unique.sort());
}

export type DshScenarioCreateRequest = Readonly<{
  scenarioId: string;
  title: string;
  category?: string;
  description: string;
  /** Optional: a 1.7.0 plugin has no such field and a 1.8.0 plugin only sends it in the payload. */
  businessSystem?: string;
  /** Optional: absent means the company-wide default, exactly as before DSH-02. */
  scope?: DshScenarioScopeRequest;
  scenarioPayload: unknown;
  status?: Extract<DshScenarioStatus, 'PUBLISHED' | 'ARCHIVED'>;
}>;

export type DshScenarioUpdateRequest = Readonly<{
  title?: string;
  category?: string;
  description?: string;
  /** Omitted means "keep the current one", never "reset to CRM". */
  businessSystem?: string;
  /** Omitted means "keep the current scope", never "reset to ALL". */
  scope?: DshScenarioScopeRequest;
  scenarioPayload?: unknown;
  status?: Extract<DshScenarioStatus, 'PUBLISHED' | 'ARCHIVED'>;
}>;

export type DshScenarioListOptions = Readonly<{
  includeArchived: boolean;
  includeDeleted: boolean;
  /** Exact, case-insensitive business-system filter; absent means "every business system". */
  businessSystem?: string;
  /**
   * DSH-02 scope filter. Absent means "do not filter", which is the Admin Console and the
   * capability-holder path; the plugin path always supplies it.
   */
  visibility?: DshScenarioVisibilityFilter;
}>;

export type DshScenarioListResult = Readonly<{
  scenarios: readonly DshStandardScenarioRecord[];
  deletedScenarioIds: readonly string[];
}>;

export type DshScenarioAttachmentUpload = Readonly<{
  fileName: string;
  mimeType: string;
  content: Buffer;
  /** Optional client-computed digest; when present it must match the bytes actually received. */
  sha256?: string | null;
}>;

/**
 * `1.0.0` -> `1.0.1`. The patch segment is the only one this service ever moves: minor and major
 * are a human decision expressed once at creation time, and nothing in the plugin contract asks
 * the server to guess when a change is "minor".
 */
export function nextDshScenarioVersion(version: string): string {
  const match = VERSION_PATTERN.exec(version.trim());
  if (!match) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      'The stored standard-scenario version is not a three-segment semantic version.',
    );
  }
  const patch = Number(match[3]) + 1;
  if (!Number.isSafeInteger(patch)) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      'The stored standard-scenario version patch segment cannot be incremented.',
    );
  }
  return `${match[1]}.${match[2]}.${patch}`;
}

/** One normalized attachment descriptor. The download path is derived, never stored as an absolute URL. */
export function toDshAttachmentMeta(
  scenarioId: string,
  file: Readonly<{
    attachmentId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    sha256: string;
  }>,
): DshScenarioAttachmentMeta {
  return Object.freeze({
    attachmentId: file.attachmentId,
    fileName: file.fileName,
    mimeType: file.mimeType,
    fileSize: file.fileSize,
    sha256: file.sha256,
    downloadUrl: dshScenarioDownloadPath(scenarioId, file.attachmentId),
  });
}

type StoredPayload = Record<string, unknown>;

/**
 * The documented read priority for a scenario's business system: the top-level field first, then
 * the plugin's payload, then `CRM`.
 *
 * The top-level field is the contract the server owns, so a value that cannot be one is a caller
 * error (the HTTP schema rejects it first and answers `DSH_SCENARIO_INPUT_INVALID`). A payload hint
 * is client data the server merely stores, so an unusable one is ignored instead of failing a write
 * that an older plugin sent.
 */
export function resolveDshBusinessSystem(topLevel: unknown, payload: unknown): string {
  if (topLevel === undefined || topLevel === null) {
    return readDshPayloadBusinessSystem(payload) ?? DSH_SCENARIO_DEFAULT_BUSINESS_SYSTEM;
  }
  const parsed = dshBusinessSystemSchema.safeParse(topLevel);
  if (!parsed.success) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      `businessSystem must be 1-${DSH_BUSINESS_SYSTEM_MAX_LENGTH} characters and must not contain path or wildcard characters.`,
    );
  }
  return parsed.data;
}

/**
 * Re-asserts the two markers that make a scenario a *standard* scenario, and stamps the business
 * system the row will carry. The rest of the payload is passed through untouched: its shape belongs
 * to the plugin contract, and the server has no business dropping fields a newer plugin understands.
 */
export function normalizeDshScenarioPayload(payload: unknown, businessSystem?: string): StoredPayload {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFIGURATION_INVALID', 'scenarioPayload must be a JSON object.');
  }
  const normalized: StoredPayload = {
    ...(payload as StoredPayload),
    sourceType: DSH_SCENARIO_SOURCE_TYPE,
    readonlyForNormalUser: true,
    // The same value as the column. The plugin's `pick()` reads this copy first, so the two must
    // never disagree; the column is the one the Console can filter and count on.
    businessSystem: readDshBusinessSystem(businessSystem) ?? DSH_SCENARIO_DEFAULT_BUSINESS_SYSTEM,
  };
  const serializedBytes = Buffer.byteLength(JSON.stringify(normalized), 'utf8');
  if (serializedBytes > DSH_SCENARIO_PAYLOAD_MAX_BYTES) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      `scenarioPayload exceeds ${DSH_SCENARIO_PAYLOAD_MAX_BYTES} bytes once normalized.`,
    );
  }
  return Object.freeze(normalized);
}

/**
 * Keeps the payload copy in step when only the business system changed (or when an attachment
 * rebuild rewrites the row). An unchanged payload is not re-normalized, so a document this build
 * did not write is not silently reshaped.
 */
export function stampDshPayloadBusinessSystem(payload: unknown, businessSystem: string): StoredPayload {
  const base: StoredPayload = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as StoredPayload
    : {};
  if (base.businessSystem === businessSystem) return Object.freeze({ ...base });
  return Object.freeze({ ...base, businessSystem });
}

export class DshScenarioService {
  public constructor(private readonly store: TransactionalControlPlaneStore) {}

  /** Read path shared by the plugin sync and the Admin Console list. */
  public async list(options: DshScenarioListOptions): Promise<DshScenarioListResult> {
    const businessSystem = options.businessSystem === undefined
      ? undefined
      : this.normalizeBusinessSystemFilter(options.businessSystem);
    const [scenarios, deletedScenarioIds] = await Promise.all([
      this.store.repositories.dshScenarios.listVisible(
        options.includeArchived,
        businessSystem,
        options.visibility,
      ),
      options.includeDeleted
        ? this.store.repositories.dshScenarios.listDeletedIds()
        : Promise.resolve<readonly string[]>([]),
    ]);
    return Object.freeze({
      scenarios,
      deletedScenarioIds: Object.freeze([...deletedScenarioIds]),
    });
  }

  public async get(scenarioId: string): Promise<DshStandardScenarioRecord | undefined> {
    return this.store.repositories.dshScenarios.getById(scenarioId);
  }

  /**
   * Enabled business units, for the plugin's "restrict this standard scenario to" picker.
   *
   * Served from the Control Plane rather than baked into the plugin so an operator can add a
   * business unit without shipping a new plugin build. Disabled units are omitted: they must not be
   * offered for a new grant, while grants that already exist keep working.
   */
  public async listBusinessUnits(): Promise<readonly DshBusinessUnitOption[]> {
    const units = await this.store.repositories.businessUnits.list(false);
    return Object.freeze(units.map((unit) => Object.freeze({
      api: unit.businessUnitApi,
      label: unit.label,
    })));
  }

  /**
   * Enabled platform users for the plugin's allow-list picker.
   *
   * Deliberately a lookup, not a grant: the whitelist itself accepts ids that are not registered
   * yet (share before someone has a profile). Disabled profiles are omitted because they cannot
   * authenticate and would therefore never see the scenario, but they stay in the registry.
   * The caller is bounded to a small result set — this is a picker, not a directory export.
   */
  public async listPlatformUserOptions(keyword: string, limit: number): Promise<readonly DshPlatformUserOption[]> {
    const [users, units] = await Promise.all([
      this.store.repositories.platformUsers.list({
        limit,
        offset: 0,
        keyword,
        includeDisabled: false,
      }),
      this.store.repositories.businessUnits.list(false),
    ]);
    const labels = new Map(units.map((unit) => [unit.businessUnitApi, unit.label]));
    return Object.freeze(users.items.map((user) => Object.freeze({
      platformUserId: user.platformUserId,
      userName: user.userName,
      businessUnitApi: user.businessUnitApi,
      businessUnitLabel: user.businessUnitApi === null ? null : labels.get(user.businessUnitApi) ?? null,
    })));
  }

  /**
   * Self-registration for the plugin's first visit (DSH-02.2).
   *
   * The only write in this service that is not an operator action: a caller the request pipeline
   * already authenticated may create *its own* roster row when the roster does not have one. Four
   * properties are deliberate and are what keep it from becoming a side door:
   *
   * - **The id is never an argument the client controls.** It is the id the credential resolved to;
   *   the body cannot name a person.
   * - **Create only.** An existing row is returned or refused, never updated: a first visit must not
   *   re-enable a profile an operator disabled, rename a colleague, or move somebody's business unit.
   * - **Classified as unknown.** `businessUnitApi` is `null`; RunAI business units and MCP business
   *   units are different vocabularies, so no automatic match exists and the honest value is "not
   *   yet classified". The consequence — only always-visible scenarios — is the documented one.
   * - **A route holder is not a roster gap.** Someone with an enabled identity route is already a
   *   legitimate user and already sees the catalogue, so no row is invented for them.
   *
   * The precedence between the four states is the contract, and it is ordered from the strongest
   * statement to the weakest: an explicit roster block beats an explicit route block, because
   * "this person is disabled" is a decision about the person while a route is only about their CRM
   * binding.
   */
  public async ensureSelfRegisteredPlatformUser(input: {
    platformUserId: string;
    userName?: string;
  }): Promise<DshSelfRegistrationOutcome> {
    const platformUserId = input.platformUserId;
    const profile = await this.store.repositories.platformUsers.getByPlatformUserId(platformUserId);
    if (profile) {
      return profile.enabled
        ? Object.freeze({ kind: 'EXISTING' as const, record: profile })
        : Object.freeze({ kind: 'PROFILE_DISABLED' as const });
    }

    const route = await this.store.repositories.identityRoutes.getByPlatformUserId(platformUserId);
    if (route) {
      return route.enabled
        ? Object.freeze({ kind: 'AUTHENTICATED_BY_ROUTE' as const })
        : Object.freeze({ kind: 'ROUTE_DISABLED' as const });
    }

    try {
      const created = await this.store.repositories.platformUsers.create({
        platformUserId,
        userName: normalizeDshSelfRegisteredUserName(input.userName, platformUserId),
        businessUnitApi: null,
        enabled: true,
        source: 'SELF_REGISTERED',
        remark: null,
      });
      return Object.freeze({ kind: 'CREATED' as const, record: created });
    } catch (error) {
      // Two first visits can race past the read above. The unique key on `platform_user_id` is the
      // arbiter, so a conflict is not a failure: re-read the row that won and answer from its state
      // exactly as if this call had read it first. Anything else is a genuine failure.
      if (!(error instanceof ControlPlaneError) || error.code !== 'MCP_CONTROL_PLANE_CONFLICT') throw error;
      const existing = await this.store.repositories.platformUsers.getByPlatformUserId(platformUserId);
      if (!existing) throw error;
      return existing.enabled
        ? Object.freeze({ kind: 'EXISTING' as const, record: existing })
        : Object.freeze({ kind: 'PROFILE_DISABLED' as const });
    }
  }

  /**
   * `POST /api/dsh/scenarios`. A first write creates `1.0.0` / revision 1; a second write for an
   * existing `scenarioId` delegates to the edit path, so a retried create can never rewind a
   * scenario that already advanced.
   */
  public async create(input: DshScenarioCreateRequest, actor: DshScenarioActor): Promise<DshStandardScenarioRecord> {
    const ownerUid = actor.platformUserId ?? this.platformUserForAdmin(actor);
    return this.store.transaction(async (repositories) => {
      const existing = await repositories.dshScenarios.getByIdForUpdate(input.scenarioId);
      if (existing) {
        const updated = await this.applyEdit(repositories, existing, {
          title: input.title,
          category: input.category,
          description: input.description,
          // `POST` on an existing id replaces the scenario's content, but a business system the body
          // does not name stays where it is: a 1.7.0 plugin re-publishing a scenario cannot know the
          // field, and silently moving the row out of its workspace would be worse than a stale
          // form value (the Console form always sends it, so an operator edit still wins).
          ...(input.businessSystem === undefined ? {} : { businessSystem: input.businessSystem }),
          // The same rule for scope: a client that has never heard of it must not widen a
          // restricted scenario back to company-wide on every re-publish.
          ...(input.scope === undefined ? {} : { scope: input.scope }),
          scenarioPayload: input.scenarioPayload,
          status: input.status,
        }, ownerUid);
        await appendDshAudit(repositories, actor, 'UPDATE_DSH_SCENARIO', updated, {
          upsertedExisting: true,
        });
        return updated;
      }
      // A new row has nothing to fall back to, so this is where the documented `CRM` default lives.
      const businessSystem = resolveDshBusinessSystem(input.businessSystem, input.scenarioPayload);
      const scope = normalizeDshScenarioScope(input.scope);
      await this.assertScopeBusinessUnits(repositories, scope);
      const created = await repositories.dshScenarios.insert({
        scenarioId: input.scenarioId,
        title: input.title,
        category: input.category ?? DSH_SCENARIO_DEFAULT_CATEGORY,
        description: input.description,
        businessSystem,
        // A brand-new row defaults to company-wide; `ALL` is the documented pre-DSH-02 behaviour.
        scope,
        version: '1.0.0',
        revision: 1,
        scenarioPayload: normalizeDshScenarioPayload(input.scenarioPayload, businessSystem),
        presetAttachments: Object.freeze([]),
        status: input.status ?? 'PUBLISHED',
        createdByPlatformUid: ownerUid,
        createdByCrmUser: actor.crmUsername,
        updatedByPlatformUid: ownerUid,
      });
      await appendDshAudit(repositories, actor, 'CREATE_DSH_SCENARIO', created, {});
      return created;
    });
  }

  /**
   * `PUT /api/dsh/scenarios/:scenarioId`. Patch semantics for the mutable fields; the version pair
   * is always advanced by exactly one step, whatever the client sent. A `businessSystem` is accepted
   * at the top level, read out of a supplied payload, or — when neither names one — left as it is.
   */
  public async update(
    scenarioId: string,
    input: DshScenarioUpdateRequest,
    actor: DshScenarioActor,
  ): Promise<DshStandardScenarioRecord> {
    const ownerUid = actor.platformUserId ?? this.platformUserForAdmin(actor);
    return this.store.transaction(async (repositories) => {
      const current = await repositories.dshScenarios.getByIdForUpdate(scenarioId);
      // A tombstone is not editable: an operator who wants it back re-publishes it through POST,
      // which is the documented upsert. Reporting 404 keeps `PUT` from silently resurrecting a
      // scenario every client has already uninstalled.
      if (!current || current.status === 'DELETED') {
        throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Standard scenario was not found.');
      }
      const updated = await this.applyEdit(repositories, current, {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.category === undefined ? {} : { category: input.category }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.businessSystem === undefined ? {} : { businessSystem: input.businessSystem }),
        ...(input.scope === undefined ? {} : { scope: input.scope }),
        ...(input.scenarioPayload === undefined ? {} : { scenarioPayload: input.scenarioPayload }),
        ...(input.status === undefined ? {} : { status: input.status }),
      }, ownerUid);
      await appendDshAudit(repositories, actor, 'UPDATE_DSH_SCENARIO', updated, {});
      return updated;
    });
  }

  /** Admin Console publish/archive toggle. Both directions are a metadata edit, so both bump. */
  public async setStatus(
    scenarioId: string,
    status: Extract<DshScenarioStatus, 'PUBLISHED' | 'ARCHIVED'>,
    actor: DshScenarioActor,
  ): Promise<DshStandardScenarioRecord> {
    return this.update(scenarioId, { status }, actor);
  }

  /**
   * `DELETE /api/dsh/scenarios/:scenarioId`. The row becomes a tombstone (`DELETED`, revision + 1)
   * and the attachment bytes are removed; the version is left at the last published edition
   * because a tombstone is not a new one.
   */
  public async softDelete(scenarioId: string, actor: DshScenarioActor): Promise<DshStandardScenarioRecord> {
    const ownerUid = actor.platformUserId ?? this.platformUserForAdmin(actor);
    return this.store.transaction(async (repositories) => {
      const current = await repositories.dshScenarios.getByIdForUpdate(scenarioId);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Standard scenario was not found.');
      const deletedFiles = await repositories.dshScenarios.deleteFilesForScenario(scenarioId);
      const deleted = await repositories.dshScenarios.update(scenarioId, {
        title: current.title,
        category: current.category,
        description: current.description,
        businessSystem: current.businessSystem,
        // The tombstone keeps its grants: the row still exists (that is what tells the plugin to
        // uninstall), and re-publishing it should not have to rediscover who was allowed to see it.
        scope: {
          scopeMode: current.scopeMode,
          businessUnitApis: current.businessUnitApis,
          allowedPlatformUserIds: current.allowedPlatformUserIds,
        },
        version: current.version,
        revision: current.revision + 1,
        scenarioPayload: stampDshPayloadBusinessSystem(current.scenarioPayload, current.businessSystem),
        presetAttachments: Object.freeze([]),
        status: 'DELETED',
        updatedByPlatformUid: ownerUid,
      });
      await appendDshAudit(repositories, actor, 'DELETE_DSH_SCENARIO', deleted, { deletedFiles });
      return deleted;
    });
  }

  /**
   * Uploads one preset attachment. The digest is computed from the bytes this process received,
   * so the stored `sha256` is evidence about the stored blob rather than a client claim; a
   * supplied digest that disagrees is rejected instead of silently overwritten.
   */
  public async addAttachment(
    scenarioId: string,
    upload: DshScenarioAttachmentUpload,
    actor: DshScenarioActor,
  ): Promise<Readonly<{ scenario: DshStandardScenarioRecord; attachment: DshScenarioAttachmentMeta }>> {
    const sha256 = createHash('sha256').update(upload.content).digest('hex');
    if (upload.sha256 && upload.sha256.toLowerCase() !== sha256) {
      throw new ControlPlaneError(
        'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
        'The supplied sha256 does not match the received file bytes.',
      );
    }
    if (upload.content.length === 0) {
      throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFIGURATION_INVALID', 'A preset attachment must not be empty.');
    }
    if (upload.content.length > DSH_SCENARIO_ATTACHMENT_HARD_MAX_BYTES) {
      throw new ControlPlaneError(
        'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
        `A preset attachment must not exceed ${DSH_SCENARIO_ATTACHMENT_HARD_MAX_BYTES} bytes.`,
      );
    }
    const ownerUid = actor.platformUserId ?? this.platformUserForAdmin(actor);
    return this.store.transaction(async (repositories) => {
      const current = await repositories.dshScenarios.getByIdForUpdate(scenarioId);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Standard scenario was not found.');
      if (current.status === 'DELETED') {
        throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Standard scenario was deleted and cannot accept attachments.');
      }
      const existingFiles = await repositories.dshScenarios.listFiles(scenarioId);
      if (existingFiles.length >= DSH_SCENARIO_MAX_ATTACHMENTS) {
        throw new ControlPlaneError(
          'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
          `A standard scenario accepts at most ${DSH_SCENARIO_MAX_ATTACHMENTS} preset attachments.`,
        );
      }
      const stored = await repositories.dshScenarios.insertFile({
        attachmentId: `att_${randomUUID().replaceAll('-', '')}`,
        scenarioId,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        fileSize: upload.content.length,
        sha256,
        content: upload.content,
      });
      // Rebuilt from the file table rather than appended to the stored array: the table is the
      // authority, so a previously corrupted metadata entry is repaired by the next upload.
      const attachments = (await repositories.dshScenarios.listFiles(scenarioId))
        .map((file) => toDshAttachmentMeta(scenarioId, file));
      const updated = await repositories.dshScenarios.update(scenarioId, {
        title: current.title,
        category: current.category,
        description: current.description,
        businessSystem: current.businessSystem,
        // Attachment churn is not a scope decision: carry the stored grants through untouched.
        scope: {
          scopeMode: current.scopeMode,
          businessUnitApis: current.businessUnitApis,
          allowedPlatformUserIds: current.allowedPlatformUserIds,
        },
        version: nextDshScenarioVersion(current.version),
        revision: current.revision + 1,
        scenarioPayload: stampDshPayloadBusinessSystem(current.scenarioPayload, current.businessSystem),
        presetAttachments: Object.freeze(attachments),
        status: current.status,
        updatedByPlatformUid: ownerUid,
      });
      await appendDshAudit(repositories, actor, 'ADD_DSH_SCENARIO_ATTACHMENT', updated, {
        attachmentId: stored.attachmentId,
        fileName: stored.fileName,
        fileSize: stored.fileSize,
        sha256: stored.sha256,
      });
      const attachment = attachments.find((entry) => entry.attachmentId === stored.attachmentId);
      return Object.freeze({ scenario: updated, attachment: attachment as DshScenarioAttachmentMeta });
    });
  }

  public async deleteAttachment(
    scenarioId: string,
    attachmentId: string,
    actor: DshScenarioActor,
  ): Promise<DshStandardScenarioRecord> {
    const ownerUid = actor.platformUserId ?? this.platformUserForAdmin(actor);
    return this.store.transaction(async (repositories) => {
      const current = await repositories.dshScenarios.getByIdForUpdate(scenarioId);
      if (!current) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Standard scenario was not found.');
      const removed = await repositories.dshScenarios.deleteFile(scenarioId, attachmentId);
      if (!removed) throw new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', 'Preset attachment was not found.');
      const attachments = (await repositories.dshScenarios.listFiles(scenarioId))
        .map((file) => toDshAttachmentMeta(scenarioId, file));
      const updated = await repositories.dshScenarios.update(scenarioId, {
        title: current.title,
        category: current.category,
        description: current.description,
        businessSystem: current.businessSystem,
        // Attachment churn is not a scope decision: carry the stored grants through untouched.
        scope: {
          scopeMode: current.scopeMode,
          businessUnitApis: current.businessUnitApis,
          allowedPlatformUserIds: current.allowedPlatformUserIds,
        },
        version: nextDshScenarioVersion(current.version),
        revision: current.revision + 1,
        scenarioPayload: stampDshPayloadBusinessSystem(current.scenarioPayload, current.businessSystem),
        presetAttachments: Object.freeze(attachments),
        status: current.status,
        updatedByPlatformUid: ownerUid,
      });
      await appendDshAudit(repositories, actor, 'DELETE_DSH_SCENARIO_ATTACHMENT', updated, { attachmentId });
      return updated;
    });
  }

  public async getAttachment(scenarioId: string, attachmentId: string): Promise<DshScenarioFileContentRecord | undefined> {
    return this.store.repositories.dshScenarios.getFile(scenarioId, attachmentId);
  }

  /**
   * An Admin Console session has no platform user of its own, but `created_by_platform_uid` is
   * NOT NULL in the published contract. The change is attributed to the reserved `admin:<account>`
   * marker rather than to a guessed platform identity: it is visibly not a routable platform user
   * and can never be mistaken for the person the Admin account belongs to.
   */
  private platformUserForAdmin(actor: DshScenarioActor): string {
    if (!actor.adminUsername) {
      throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'A standard-scenario change requires a platform user or an Admin account.');
    }
    return `admin:${actor.adminUsername}`.slice(0, 128);
  }

  private async applyEdit(
    repositories: ControlPlaneRepositories,
    current: DshStandardScenarioRecord,
    changes: Readonly<{
      title?: string;
      category?: string;
      description?: string;
      businessSystem?: string;
      scope?: DshScenarioScopeRequest;
      scenarioPayload?: unknown;
      status?: Extract<DshScenarioStatus, 'PUBLISHED' | 'ARCHIVED'>;
    }>,
    ownerUid: string,
  ): Promise<DshStandardScenarioRecord> {
    const businessSystem = this.resolveEditedBusinessSystem(current, changes);
    const scope = normalizeDshScenarioScope(changes.scope, {
      scopeMode: current.scopeMode,
      businessUnitApis: current.businessUnitApis,
      allowedPlatformUserIds: current.allowedPlatformUserIds,
    });
    await this.assertScopeBusinessUnits(repositories, scope);
    // A payload the caller did not touch is not re-normalized: only its business-system copy is
    // restamped, so a document written by another build is not silently reshaped by an unrelated
    // edit (a title change must not rewrite the plugin's configuration).
    const scenarioPayload = changes.scenarioPayload === undefined
      ? stampDshPayloadBusinessSystem(current.scenarioPayload, businessSystem)
      : normalizeDshScenarioPayload(changes.scenarioPayload, businessSystem);
    return repositories.dshScenarios.update(current.scenarioId, {
      title: changes.title ?? current.title,
      category: changes.category ?? current.category,
      description: changes.description ?? current.description,
      businessSystem,
      scope,
      version: nextDshScenarioVersion(current.version),
      revision: current.revision + 1,
      scenarioPayload,
      presetAttachments: current.presetAttachments,
      // A tombstone only comes back through an explicit re-publish, never through an edit.
      status: current.status === 'DELETED' ? 'PUBLISHED' : changes.status ?? current.status,
      updatedByPlatformUid: ownerUid,
    });
  }

  /**
   * Rejects a grant that names a business unit which does not exist.
   *
   * The alternative is a stored grant that can never match anybody, which looks configured in the
   * Console and silently grants nothing. The check is a single `IN` query, and it only runs when
   * the scope actually grants units — an `ALL` scenario touches no reference data at all.
   */
  private async assertScopeBusinessUnits(
    repositories: ControlPlaneRepositories,
    scope: DshScenarioScopeInput,
  ): Promise<void> {
    if (scope.scopeMode !== 'RESTRICTED' || scope.businessUnitApis.length === 0) return;
    const existing = await repositories.businessUnits.findExistingApis(scope.businessUnitApis);
    const known = new Set(existing);
    const missing = scope.businessUnitApis.filter((api) => !known.has(api));
    if (missing.length > 0) {
      throw new ControlPlaneError(
        'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
        `Unknown business unit(s): ${missing.join(', ')}. Create them in the Admin Console first.`,
      );
    }
  }

  /**
   * The business system an edit should leave behind.
   *
   * The top-level field wins and must be usable (it is the field this server owns). When a payload
   * is supplied its hint is next. When neither names one the row keeps what it has — resetting to
   * `CRM` on every payload rewrite would move a TAPD scenario out of its workspace the first time a
   * 1.7.0 plugin saved it.
   */
  private resolveEditedBusinessSystem(
    current: DshStandardScenarioRecord,
    changes: Readonly<{ businessSystem?: string; scenarioPayload?: unknown }>,
  ): string {
    if (changes.businessSystem !== undefined) {
      return resolveDshBusinessSystem(changes.businessSystem, undefined);
    }
    if (changes.scenarioPayload !== undefined) {
      return readDshPayloadBusinessSystem(changes.scenarioPayload) ?? current.businessSystem;
    }
    return current.businessSystem;
  }

  /**
   * A filter is strict as well: silently ignoring a value the contract cannot represent would answer
   * "every scenario" to a typo, which reads exactly like a filter that matched everything.
   */
  private normalizeBusinessSystemFilter(value: string): string {
    const parsed = dshBusinessSystemSchema.safeParse(value);
    if (!parsed.success) {
      throw new ControlPlaneError(
        'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
        `businessSystem must be 1-${DSH_BUSINESS_SYSTEM_MAX_LENGTH} characters and must not contain path or wildcard characters.`,
      );
    }
    return parsed.data;
  }
}

async function appendDshAudit(
  repositories: Readonly<{ audits: AuditRepository }>,
  actor: DshScenarioActor,
  operation: string,
  scenario: DshStandardScenarioRecord,
  summary: Readonly<Record<string, unknown>>,
): Promise<void> {
  try {
    await repositories.audits.append({
      occurredAt: new Date(),
      correlationId: randomUUID(),
      channel: 'ADMIN',
      actorAdmin: dshAuditActor(actor),
      ...(actor.platformUserId ? { platformUserId: actor.platformUserId } : {}),
      ...(actor.crmUsername ? { salesforceUsername: actor.crmUsername } : {}),
      operation,
      recordId: scenario.scenarioId,
      result: 'PASS',
      outcome: 'SUCCESS',
      requestSummary: {
        scenarioId: scenario.scenarioId,
        title: scenario.title,
        businessSystem: scenario.businessSystem,
        status: scenario.status,
        version: scenario.version,
        revision: scenario.revision,
        // DSH-02: a visibility change is a governance event, so the audit answers "who could see
        // this afterwards". The grant lists are summarized, not copied: business-unit codes are not
        // personal data, but naming the allow-listed individuals would scatter an org chart into the
        // audit table, so only the count is recorded.
        scopeMode: scenario.scopeMode,
        businessUnitApis: scenario.businessUnitApis,
        allowedPlatformUserCount: scenario.allowedPlatformUserIds.length,
        ...summary,
      },
    });
  } catch (error) {
    throw new ControlPlaneError(
      'MCP_ADMIN_AUDIT_FAILED',
      'The standard-scenario change was rolled back because its audit record could not be persisted.',
      { cause: error },
    );
  }
}

/** `actorAdmin` is VARCHAR(128); a plugin actor is recorded as `dsh:<platformUserId>`. */
function dshAuditActor(actor: DshScenarioActor): string {
  return (actor.adminUsername ?? `dsh:${actor.platformUserId ?? 'unknown'}`).slice(0, 128);
}

# ADR-0037: Standard-scenario visibility by business unit — a third register, and the rule that keeps it from leaking into the MCP request path

- Status: Accepted for P12 (DSH-02)
- Date: 2026-12-03
- Extends: DSH-01 / DSH-01.1 (`docs/sfoa/DSH_STANDARD_SCENARIOS_API.md`), ADR-0034 (scoped Console
  accounts and the default-deny endpoint table)
- Scope constraint: this ADR answers "which standard scenarios may this person see". It must not
  change **MCP account routing**, **Tool availability**, **DML policy evaluation**, or the identity
  runtime's request-scoped authorization. The MCP request path is not touched at all; the new
  registers are read only by the Admin API's DSH surface.

## Context

DSH standard scenarios were all-or-nothing: `GET /api/dsh/scenarios` returned every `PUBLISHED` row to
every caller. The business now needs to hand a scenario to one 事业体 (business unit) and not to the
others, and it needs to do so **without** giving every such user a Salesforce account.

Four facts about the existing system shaped every decision below, each measured rather than assumed:

- **Authentication was proxy-bound to the identity route.** `DshActorResolver` resolved a token to a
  `sfoa_identity_route` row and treated "no enabled route" as "anonymous". A person with no CRM
  account therefore could not be authenticated at all, even though the requirement explicitly wants
  them to install read-only standard scenarios.
- **There was no place a person's business unit could live.** `sfoa_identity_route` carries
  `platform_user_id`, `user_name`, `salesforce_username` and one capability flag. It is a *binding*
  table: one row per (platform user, CRM account) pair, deleted when the binding is revoked. A
  business unit is not a property of a CRM binding — it survives the binding, and it exists for
  people who have none.
- **The permission that governs scenarios is a route column.** `can_manage_dsh_scenarios` is read
  from the route, so widening "who is authenticated" must not widen "who can write".
- **Nothing in the MCP runtime reads scenarios.** The DSH surface is an Admin API concern; the MCP
  server, Tool governance, DML policies and the identity runtime never look at
  `crm_dsh_standard_scenarios`. This is the property that makes DSH-02 safe to add without a
  request-path risk, and it is worth stating because the requirement's hard constraint is exactly
  that.

## Decision

### 1. Three registers, three questions, no overlap

| Register | Question it answers | Who has a row |
| --- | --- | --- |
| `sfoa_platform_user` | Who is this person, which business unit, may they use the platform | **Everyone** |
| `sfoa_identity_route` | Which Salesforce account do they run as, may they manage standard scenarios | Only people with a CRM account |
| `sfoa_business_unit` | Which units exist, what is each called | Master data |

`sfoa_platform_user` is the **superset**; `sfoa_identity_route` is an optional attachment. A CRM user
appears in both, keyed by the same `platform_user_id`. A non-CRM user appears only in the profile
register and has no route, credential, or CRM account.

Three rules keep the overlap from becoming duplication:

1. **One field, one owner.** `platform_user_id` and `user_name` are owned by the profile;
   `salesforce_username` and `can_manage_dsh_scenarios` are owned by the route; `business_unit_api`
   is owned by the profile. Neither table caches the other's fields. The route page reads the profile
   only to *pick* a person (it fills two form fields), never to store a copy.
2. **A profile is created once.** `POST /admin/api/platform-users` is the only insert. The route page
   does not create profiles as a side effect of creating a route — a typo in a route form must not
   mint an identity.
3. **The two are read-only to each other.** The route page cannot change a business unit; the profile
   page cannot change a CRM binding. Each page links to the other rather than reaching into it.

### 2. Authentication and write authorization come from different places

This is the load-bearing change:

```
auth.authenticated            = route.enabled  OR  profile.enabled
auth.canManageStandardScenario = route.enabled AND route.can_manage_dsh_scenarios
auth.businessUnitApi          = profile.business_unit_api  (only when authenticated)
```

Consequences, each deliberate:

- A non-CRM user is a legitimate **reader** and never a writer. `canManageStandardScenario` remains a
  route column, so DSH-01's answer to "who may edit standard scenarios" is unchanged.
- Disabling a profile de-authenticates the person even if their route is still enabled. That is the
  correct precedence: "may this person use the platform at all" outranks "do they have a CRM binding".
- Enabling a route without a profile still authenticates (the route is the older register and a
  deployment may upgrade the code before running migration 020's backfill). Migration 020 inserts a
  profile for every existing route so the two agree in practice; the resolver's `OR` is the safety
  net, not the design.

### 3. Visibility is a union of grants, resolved per request

```
visible = scopeMode = 'ALL'
        OR caller.businessUnitApi ∈ scenario.businessUnitApis
        OR caller.platformUserId ∈ scenario.allowedPlatformUserIds
```

- `scopeMode` defaults to `ALL`, and migration 021 sets every existing row to `ALL`. Deploying DSH-02
  changes nobody's visible set.
- There is **no deny list**. A deny rule would need an evaluation order ("does my unit's grant beat
  this person's deny?"), and every such order is a support call waiting to happen. Revoking access is
  removing a grant.
- Comparison is **case-sensitive** (`utf8mb4_0900_as_cs`). Business-unit codes and platform-user ids
  are identifiers that people type; folding case would make `SALES_EAST` and `sales_east` alias to
  the same unit, and the second one created would be indistinguishable from the first in the UI.
- Resolution happens on every list/download; nothing is cached. The cost is one indexed join — the
  list query adds `EXISTS` subqueries rather than post-filtering in TypeScript, so the page size and
  `total` stay honest.

### 4. `RESTRICTED` with no grants is an error, not a silent empty set

`RESTRICTED` + both lists empty means "visible to nobody". The server refuses it (`400
MCP_CONTROL_PLANE_CONFIGURATION_INVALID`) instead of storing it. A scenario nobody can see is
indistinguishable from a bug to the person who cannot see it, and the operator who made the mistake
gets no signal because the write succeeds. `ALL` is the explicit way to say "everyone".

### 5. The write contract distinguishes "omitted" from "clear"

`scope` is optional in `POST`/`PUT`. Omitting the whole block keeps the stored scope; omitting **one
list** while naming the other keeps that list. This lets a caller add a person without echoing the
business units back, which is what a plugin editing one field actually has. `scopeMode: 'ALL'` is the
only way to clear both lists, and it says so.

### 6. A non-manager never receives the allow-list

`allowedPlatformUserIds` is stripped for callers without `canManageStandardScenario`.
`businessUnitApis` is **not** stripped: it is "which units is this scenario for", which the plugin
needs to explain the catalogue. The allow-list is "who was individually named", which is an
organizational fact about other people and is none of a normal user's business.

### 7. Revoking visibility does not issue a cleanup instruction

When a scenario stops matching a caller, it simply disappears from their list. It is **not** added to
`deletedScenarioIds`, and no other signal is sent. The plugin treats "absent" as unavailable and keeps
its local copy.

The alternative — telling the plugin to uninstall — would make a mistyped business unit destroy
users' local data, and the API has no way to distinguish a mistake from an intent. The price is that
"revoked" and "deleted" are indistinguishable on the wire; the mitigation is that a real delete
leaves a tombstone and a revoked-then-restored scenario keeps its `revision`. This boundary is
documented in `DSH_STANDARD_SCENARIOS_API.md` §1.4.3 and §9 rather than left implicit.

### 8. Two new Console modules, and the scope editor reads them read-only

`business-units` and `platform-users` join `ADMIN_MODULE_IDS` as full modules with their own write
endpoints in the ADR-0034 table. `standard-scenarios` additionally owns **read-only** grants for
`GET /business-units` and `GET /platform-users`, because its scope editor is unusable without both
vocabularies. The table stays method-sensitive, so a scoped account holding 标准场景管理 can populate
the editor and cannot create a unit or a person (`module-paths.test.ts` pins this).

The ids sit **before** `standard-scenarios` in the array, because navigation order is the module
contract (ADR-0034 §1) and the three pages read as one workflow: route → person/unit → scenario.

## Consequences

- **Deploying DSH-02 requires migration 020's backfill.** `sfoa_platform_user` is the superset, so a
  deployment that ships the code without the backfill is not broken (route-based authentication still
  works) but 用户与事业体 will look incomplete. The migration is therefore part of the release, not an
  optional cleanup.
- **Business units are master data with a physical delete guarded by reference counts.** Deleting one
  still referenced answers `409` and reports the counts; the operator path is "disable, reassign,
  delete". Disabling is reversible and stops the unit matching new grants while keeping stored grants
  readable.
- **The allow-list accepts unknown platform-user ids.** That supports "authorize now, onboard later"
  and avoids an ordering dependency between the two registers. The cost is that a typo is only
  visible as "that person still cannot see it"; the Console mitigates it with a picker that searches
  the register.
- **`RESTRICTED` costs one extra pair of queries per list.** `attachScopes()` batches the grants for
  the returned page (two queries total, not two per row). The manager path skips the filter entirely.
- **A third register is a third thing to keep clean.** Nothing enforces that a person's profile name
  matches their route's `user_name`; they are independent display strings. Reconciling them is a
  reporting task, not a constraint.

## Verification

- `packages/sfoa-control-plane`: `migrations.test.ts` covers 020/021 ordering, checksums, the
  `scope_mode` column and the six new indexes; the DSH service tests cover `ALL`/`RESTRICTED`
  normalization, the empty-`RESTRICTED` refusal, unknown business units, and the ≤50/≤500 limits.
- `packages/sfoa-admin-api`: `dsh-scenarios.test.ts` adds
  - `DSH-02 visibility scope: business units, allow-list, non-CRM users and attachment parity` —
    a CRM user in the granted unit sees it, a CRM user outside it does not, a **route-less** user with
    a granted profile sees it, a user named only in the allow-list sees it, a disabled profile sees
    nothing, and the attachment download answers `404` for every invisible combination;
  - `DSH-02 business units: authenticated vocabulary, anonymous empty list, disabled excluded`.
  `module-paths.test.ts` pins that `standard-scenarios` reaches the two vocabularies read-only.
- `packages/sfoa-admin-web`: `BusinessUnitsAndPlatformUsers.test.tsx` covers the unit register (API
  field locked on edit) and the profile register (id locked on edit, source column, per-line import
  failures); `StandardScenariosPage.test.tsx` asserts the `全员可见` chip renders from the scope
  columns.
- `docs/sfoa/DSH_STANDARD_SCENARIOS_API.md` is the client contract and is updated in the same change:
  §1.1.1 (authentication ≠ authorization), §1.3 (the two new `auth` fields), §1.4 (the model),
  §5.7 (the write contract), §9 (the known boundaries).

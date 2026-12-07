# SFoA Enterprise MCP Project Baseline

Baseline ID: **P7-MAINTAINER-SKILL-BL-1.0**

Baseline date: 2026-09-01

Authority: This file is the single authoritative delivery-plan baseline for SFoA Enterprise MCP.

## Project vision

Provide an enterprise MCP runtime for Salesforce on Alibaba Cloud (SFoA) that Dify, WorkBuddy, Codex, Cursor, and other MCP-capable agents can use under the real Salesforce identity of the requesting platform user.

## Goals

- Reuse Salesforce's official DX MCP providers and official Node SDKs wherever possible.
- Route each authenticated platform user to a request-scoped Salesforce user connection.
- Let Salesforce enforce CRUD, FLS, sharing, validation, Flow, Trigger, and native permissions.
- Support stdio for local development and Streamable HTTP for remote agents.
- Provide explicit Tool governance and a minimal CREATE/UPDATE allowlist in later phases.
- Make architecture, tests, phase Gates, and Upstream divergence auditable by humans and AI agents.
- Publish one versioned Salesforce Agent operating contract through MCP-native and generated client surfaces without turning guidance into authorization.
- Let the MCP host derive only explicitly configured platform-user Lookup and AI-created marker fields from trusted request context while preserving the generic DML and Salesforce authorization boundaries.
- Build record links only from an explicit trusted Lightning HTTPS origin, never from Agent input or guessed/Connection-derived hosts.
- Record an ordered, bounded, secret-safe evidence chain for each definite MCP Tool invocation without inferring a broader Agent business task.
- Give development agents one advisory, portable project map and local read-only diagnostic toolkit without exposing internal MySQL as a business MCP capability.

## Non-goals

- Reimplementing Salesforce's permission engine.
- Building business-analysis Tools such as `pipeline_analysis` or `customer_analysis` when agents can compose generic data/metadata Tools.
- DELETE support in the initial mutation phase.
- General Metadata repositories, evidence graphs, runtime replicas, or a runtime form engine. AMEND-006 permits only bounded current UI configuration snapshots for effective CREATE context.
- Complex Vault, ABAC, approval, zero-trust, RBAC, database, Redis, or key-lifecycle platforms before a proven requirement.
- A production React Admin UI during P0.
- A generic default/constant/expression engine, metadata synchronization, object-specific workflow, or client-supplied strict managed value.
- Agent reliability scoring, LLM judging, Agent-intent inference, Conversation aggregation, RAG, or a second Salesforce permission engine.

## Architecture principles

2026-11-06 selected-form amendment: bounded current configuration and deterministic
assessment now cover opt-in desktop CREATE/UPDATE and native Create/Update Quick
Actions, with a separate lazy DIAGNOSTIC configuration scope and USER authorization.
This is the limited extension to the earlier CREATE-only snapshot scope, not a
general Salesforce UI/runtime replica. Implementation and acceptance evidence are
tracked in [the fixed design matrix](RECORD_CHANGE_PRECISION_20261106.md).

1. **Upstream first:** REUSE, then EXTEND, then official SDK, then minimal standard API provider.
2. **Request identity is authoritative:** a remote request must not choose an arbitrary Salesforce username.
3. **Salesforce authorizes:** the runtime selects an identity; Salesforce decides what that identity can do.
4. **Composition over patching:** add SFoA hosts, providers, adapters, and middleware without rewriting official Tools.
5. **Generic capabilities over business analysis:** expose deterministic Salesforce operations and return evidence; let the agent reason.
6. **Bounded mutation:** CREATE/UPDATE only, with explicit object/operation allowlists; absent configuration means DENY.
7. **Two transports:** retain stdio and add Streamable HTTP through the official MCP TypeScript SDK.
8. **Evidence-based Gates:** PASS/PARTIAL/FAIL/NOT TESTED are backed by commands or source references.
9. **Simple until needed:** no database switch or Redis in the first version without an observed need.
10. **Audit is isolated evidence:** request evidence never crosses users/calls, secrets are centrally redacted, and Runtime Audit failure cannot change a Tool or Salesforce mutation outcome.

## Technology baseline

| Layer | Baseline |
| --- | --- |
| Backend | Node.js current LTS, strict TypeScript, Salesforce DX MCP providers, official MCP TypeScript SDK, official `@salesforce/*` packages, Yarn Classic workspaces |
| Local transport | stdio |
| Remote transport | Streamable HTTP, stateless first |
| Admin UI (P5) | React, TypeScript, Vite, Ant Design, TanStack Query, React Router |
| Agent guidance (P6) | Pure strict TypeScript canonical Playbook `1.14.0`; MCP Instructions, Resources, Prompt, governed Tool fallback; deterministic Dify/WorkBuddy artifacts; safe managed-field capability facts and selected-form CREATE/UPDATE guidance; Admin Web must be rebuilt when this bundled contract changes |
| Database | P0-P4: none. P5 introduces MySQL 8.x for durable SFoA-owned routes, Tool enabled state, CREATE/UPDATE policy, Diagnostic configuration, safe runtime settings, and audit. P6-DML-01 adds one constrained managed-field child table. P7-01 compatibly evolves the Audit master and adds ordered Event/API and bounded Payload Evidence children. MySQL never stores Salesforce tokens/private keys or replicates Salesforce permissions, except the default-off, maintainer-authorized Buntu validation raw-token troubleshooting evidence defined by ADR-0016. |
| Cache | In-process only where safe; no Redis without a demonstrated requirement |
| Secrets | `.env.local`/shell session; no secrets or private keys in Git |

## Environment baseline

The authoritative machine record is `docs/sfoa/ENVIRONMENT_BASELINE.md`.

Current summary: Git, Node v24.13.0, npm 11.6.2, Yarn 1.22.22, MySQL 8.0.30, P0 fresh SFoA JWT/direct/official SOQL/metadata, P1 real two-user isolation, P3 live CREATE/UPDATE, P4 USER context plus the independent live DIAGNOSTIC chain, and the P5 full-stack Control Plane all pass. P6 USER_BOUND/Buntu identity, Playbook `1.1.0`, and trusted managed-field/link implementation are present on `main` at `c849e577`. P7-01 through P7-06 are Maintainer-complete. P7-07 adds the Admin-only trace read model and Workbench. P7-08 adds one advisory canonical Maintainer Skill and local read-only diagnostics. P7-09 makes Salesforce Connection creation lazy, request-scoped, and Promise-memoized: local/route-only/protocol operations create zero Connections, while each Salesforce-dependent USER or DIAGNOSTIC request creates exactly one role-bound Connection with no cross-request cache. Original stdio and Streamable HTTP regressions remain required. Production Salesforce access remains direct `@salesforce/core` JWT with no CLI runtime or Connection/token cache. Upstream lint and Windows Yarn execution debt remain explicitly isolated.

## Upstream strategy

- Official repository: `https://github.com/salesforcecli/mcp.git`
- Remote name: `upstream`
- Company remote: `origin = https://github.com/ElioLin/sfoa-enterprise-mcp.git`
- Audited commit: `670234dbdca4d3fcdebd9d58b231e311fd34aeec`
- Default rule: no edits to official Salesforce implementation files unless an extension cannot satisfy a proven requirement.
- Detailed policy and divergence register: `docs/sfoa/UPSTREAM_STRATEGY.md`.

## Project phases and Gates

| Phase | Scope | Exit Gate |
| --- | --- | --- |
| P0 | Official DX MCP architecture and SFoA compatibility | Environment, Upstream build/test and recorded lint baseline, architecture/auth audit, protocol schemas, live SFoA JWT/direct/official SOQL and one official CustomObject metadata retrieval, HTTP/stdio regressions, decisions and risks documented |
| P1 | Request-scoped identity routing | Authenticated `platformUserId` resolves to one Salesforce identity; concurrent-request isolation tests pass; no client-selected username escape |
| P2 | Remote MCP runtime and Tool governance | Streamable HTTP production host, stdio retained, Tool allow/deny governance, protocol/security/load tests |
| P3 | Minimal generic DML and object allowlist | Generic CREATE/UPDATE provider, absent config DENY, CRUD/FLS remains Salesforce-enforced, DELETE unavailable |
| P4 | Diagnosis and runtime context | Reuse official SOQL/metadata/Apex/code-analysis; only minimal new deterministic context capabilities |
| P5 | React Admin Console | Admin app for routing, allowlists, Tool control, audit, and system configuration; no Salesforce permission replica |
| P6 | Client identity, canonical Agent Playbook, trusted managed CREATE/UPDATE fields, explicit record-link origin, and Dify/WorkBuddy real-agent evaluation | USER_BOUND/Buntu/Internal identity remains authoritative; constrained managed rules pass migration/Admin/runtime/isolation/no-late-dispatch Gates; versioned MCP-native behavior contract passes protocol/isolation/drift Gates; later real-client interoperability and stable multi-step evaluation suite pass |
| P7 | End-to-end Audit evidence and AI-assisted operations diagnostics | P7-01 compatible master/detail schema first; later request isolation, async fail-open persistence, transparent Salesforce/MCP evidence, Chinese-first Workbench, and read-only operations diagnostics pass their phase-specific security/concurrency/performance Gates |

Phase order may change only with a same-change update to this file, `CHANGELOG.md`, and an ADR when architectural.

## Phase Gates

- A later phase must not begin until the current phase result is reviewed.
- Required results are `PASS`, `PARTIAL`, `FAIL`, `NOT TESTED`, or `KNOWN UPSTREAM DEBT`. The last value is valid only for a reproduced, unchanged Upstream baseline and never for SFoA-owned changed code.
- A missing external credential can yield only the phase-specific documented `PARTIAL` result when all independent engineering work is complete and the blocked Gates are explicit.
- Build, test, lint, and integration results must be rerun after material implementation changes.

## Current phase

2026-11-05: **Agent Material Workflows HOTFIX-01** continues the fetched feature
branch at `28f17d1`, preserving its p0 ancestry. Source changes address bounded DOCX
body coverage, independent reading/original/publication merges, known attachment
rejection before persistence, Playbook 1.13.3 Critical dependency consistency, and
trusted OpenClaw native-evidence/task-note continuity. Root builds follow Yarn's
resolved workspace dependency graph. No runtime identity/DML input gate, database
migration, deployment or remote configuration change is added. Local verification,
historical failures, exact commits and host limits are tracked in the
[HOTFIX report](AGENT_MATERIAL_WORKFLOWS_HOTFIX_01.md). Real WeCom, model business
flows and Salesforce writes are NOT_RUN_BY_REQUEST in this hotfix; the deployed
versions and historical partial business acceptance below remain historical facts.

2026-11-05: **Agent material workflows** is implemented on
`feature/agent-material-workflows` from fetched `61f8a0c11f7acb9d56f95762014335fd0c2aab05`.
The authorized four batches cover host material continuity/reading, task-based
mapping and applicable duplicate checks, default-off CREATE value facts, and
attachment attempt recovery. Identity, existing direct/batch/compound MCP calls,
governance and managed-field boundaries remain. Core runtime `1f060ed` and
Playbook 1.13.2 / guidance `94aa661` are deployed to the authorized 203 test server;
the actual 29-tool set and direct mutation schemas are retained. Repeated-model
verification passed 18/18 candidate journeys versus the frozen baseline 15/18, with
identical old Provider runtime and synthetic SDK scope. It is recorded separately
from real-material reading and channel/Salesforce
acceptance. The first live Salesforce fixture was rejected by active business rules.
Follow-up `b613ae4` fixes local-path OpenClaw plugin registration when optional
keyed storage is denied, and declares the host task tool contract. Actual WeCom
identity/read-only UAT passed. In the user-selected customer/factory scope,
actual WeCom created Visit-004242, applied a two-field time patch and archived the
573-byte CSV. The 20ea task observer still failed live; 72eeb22 uses trusted prompt
run bindings and passed the subsequent real WeCom query/target-note/readback.
Fresh DOCX reading/archive/result observation also passed in actual WeCom;
task-level archive-choice notes remain incomplete in that run. Nine-original actual
WeCom reading and new-task isolation were then verified. Guidance 9c4fda9 uses the
official plugin hot reload; E3 retained the same nine materials and marked the task
COMPLETE without Salesforce writes. Native coverage feedback, accepted-archive
selection retest and full live batch/compound acceptance remain incomplete. Adapter
state on this installation is memory-only and requires revalidation after Gateway
restart; restored targets are not a restored material ledger. See the
[acceptance follow-up](AGENT_MATERIAL_WORKFLOWS_ACCEPTANCE_FOLLOWUP.md),
[delivery record](AGENT_MATERIAL_WORKFLOWS_DELIVERY.md) and
[ADR-0035](adr/ADR-0035-agent-material-workflows.md). Overall business acceptance
remains PARTIAL; this is not a production release.

2026-10-26: **OpenClaw business-task autonomy, source delivery** is based on fetched
origin/main 12df237f7ab03c4771109813b84f715a29e9e32d, branch
codex/openclaw-business-autonomy. Salesforce-embedded OpenClaw remains paused
and is not a prerequisite. Canonical four business Skills and Playbook 1.12.0 allow
faithful material synthesis and reliable related completion in Agent-prepared
CREATE/UPDATE payloads. Minimal Patch is actual task changes, rather than a list
of fields spoken by the user. Applicable configured CREATE Owner fallback is used
by omission without mandatory clarification. Record Type selection remains a Tool
dependency, not a forced user dialog. UI API/Describe field semantics, Picklist
continuation, label-first permission text and full text fallback improve evidence
delivery without changing DML/identity authority. Task field projection recovers
oversized client responses while retaining required fields and controllers.
Test-server rollout, native same-model mock DML and real 2026-10-27 WeCom read-only
requests have evidence. The user-reported 12:22 follow-up read the two current
Skills and received one complete projected context after recovering from a stale
Record Type; trusted identity and zero mutations are audited. Response-quality
limits remain recorded. This is partial runtime verification, not live
Salesforce write or attachment/voice acceptance. See [delivery](OPENCLAW_BUSINESS_AUTONOMY_DELIVERY.md).
This current contract supersedes the historical interaction restrictions below;
historical test/deployment evidence is retained as historical evidence.


2026-12-07: DSH-02.2 lets the standard-scenario plugin register its own users.
`POST /api/dsh/platform-users/register` creates a `sfoa_platform_user` row for the caller a token or
a client-token-gated platform-identity header already authenticated: the id comes from that
credential, the display name from an optional `userName` (sanitized, falling back to the id), and
the row is written as `business_unit_api = NULL`, `enabled = 1`, `source = SELF_REGISTERED`
(migration 022 widens the `source` CHECK constraint only — no column width, no table, no backfill).
It is create-only and idempotent: an existing enabled profile answers `200` with that row, an
existing disabled profile answers `409 DSH_PLATFORM_USER_DISABLED`, an enabled identity route
answers `200` with `platformUser: null` because its holder is already a legitimate user, and a
disabled route answers `409 DSH_PLATFORM_USER_ROUTE_DISABLED`. Profile state deliberately outranks
route state, because "this person is disabled" is a decision about the person while a route is only
their CRM binding, and no profile or route is ever updated, re-enabled or renamed by a first visit.
The platform user id is never accepted from the body or the query, and an Admin session — an
operator, not a platform user — is refused with `401 DSH_SCENARIO_TOKEN_INVALID`. The resolved
`verifiedPlatformUserId` stays an internal actor-resolution field: it is not part of the `auth` DTO
and is never serialized. Console side: the roster page labels the new source and its business-unit
filter gained a 「未归类（待分配）」view (`GET /admin/api/platform-users?unclassified=true`), which is
the queue an operator works through to assign the business unit that decides visibility. No MCP
account routing, Tool, Provider, identity-route matching, DML governance or Audit fail-open
semantic change; see [the scenario client contract](DSH_STANDARD_SCENARIOS_API.md) §2 / §6 / §9.

2026-12-03: DSH-02 splits standard-scenario visibility from platform identity. A scenario now carries
`scopeMode` (`ALL`, the default and what migration 021 writes on every existing row, or `RESTRICTED`)
and, when restricted, a union of 事业体 codes and individually named platform users; there is
deliberately no deny list, and a `RESTRICTED` scenario that grants nobody is refused at write time
rather than stored invisible. Because "authenticated" no longer implies "has a Salesforce account",
the platform gains `sfoa_platform_user` — the superset roster for **every** platform user — while
`sfoa_identity_route` stays the optional CRM binding keyed by the same `platform_user_id`;
`sfoa_business_unit` is master data whose immutable, case-sensitive `business_unit_api` is the only
matching key and whose `label` can be renamed without moving a grant. `authenticated` is therefore
`route.enabled OR profile.enabled`, while `canManageStandardScenario` remains
`route.enabled AND can_manage_dsh_scenarios`, so a Salesforce-free colleague is a legitimate reader
and never a writer. Scope is the Admin API DSH surface, the control-plane schema, and two new Console
modules (用户与事业体, 事业体管理): no MCP account routing, Tool, Provider, DML governance or Audit
fail-open semantic changes, and revoking visibility never becomes a plugin cleanup instruction. Two
read-only plugin vocabularies back the scope editor: `/api/dsh/business-units` (any authenticated
caller) and `/api/dsh/platform-users?q=` (managers only, bounded lookup, never a directory export).
See
[ADR-0037](adr/ADR-0037-standard-scenario-visibility-by-business-unit.md) and
[the scenario client contract](DSH_STANDARD_SCENARIOS_API.md) §1.4 / §5.7 / §9.

2026-10-15: ADR-0034 gives the Console more than one account without giving it a user-management
module. `SFOA_ADMIN_ADDITIONAL_ACCOUNTS_JSON` registers plaintext accounts beside the existing
`SFOA_ADMIN_USERNAME`/`SFOA_ADMIN_PASSWORD`, each naming the Console modules it may use; a **module**
is an explicit set of `(method, path)` endpoints over the existing `/admin/api` surface, default-deny,
with the bootstrap Admin short-circuiting the gate so it keeps its historical 404/405 semantics. The
Console reads `GET /admin/api/auth/me`'s required `modules` list for its navigation, its landing page
and an in-place 403. `actor_admin` (migration 015) attributes `ADMIN_ACTION` audit rows to a Console
account, with an `actorAdmin` filter on the existing audit search. Invalid configuration fails startup,
and the file is re-read only on restart. Scope is the console account-access layer only: no MCP Tool,
Tool schema, provider, request lifecycle, governance snapshot, audit writer or Salesforce path is
touched, and agents using the MCP tools are unaffected. See
[ADR-0034](adr/ADR-0034-scoped-console-accounts.md).

2026-09-13: SFOA OpenClaw Skill Foundation starts from the verified complete
`origin/feature/openclaw-multimodal-input` at
`0944b568aa8d931a127e4c4a914514a9f02b7393`, on
`feature/openclaw-sfoa-skill-foundation`. The long-term
[Skill Suite baseline](SFOA_OPENCLAW_SKILLS_BASELINE.md) defines five specialized
business/technical Skills while retaining the developer-only maintainer Skill.
That phase implemented only `crm-core` and minimally generalized canonical
Skill delivery. No MCP Tool or OpenClaw Core change is included. Runtime deploy,
automatic invocation and real WeCom acceptance are separate evidence gates;
current status is tracked in [the Core report](SFOA_CRM_CORE_SKILL.md).

2026-09-15: Skill-02B completes the `crm-record-change` doctrine on
`feature/openclaw-crm-record-change-02b` based on `main`
`3adae7b6abcdf53d12d2878aa4f79d055bebf2a1` (the true Skill-02A FINAL remote tip).
It adds UPDATE readiness (`TARGET_RESOLVED`, Minimal Patch, `CREATE Required !=
UPDATE Missing Required`, no CREATE-default reapplication, no Owner fallback
injection, no silent Record Type change, the honest Dynamic Forms UPDATE
capability boundary), the full batch doctrine (per-record readiness, same-object
grouping, the 1..200 bound, bounded sequential `>200` execution that halts on an
unknown outcome, `allOrNone` policy, `clientReferenceId` as correlation only) and
outcome reconciliation (`FAILED != UNKNOWN`, read-back is not transaction proof).
Skill files go 7 → 9 and the machine gate 32 → 63 tests, with a new executable
decision model (`record-change-gates.mjs`) so the gate checks behaviour rather than
prose. No MCP Tool, DB state, Identity Route, governance, migration or Runtime file
changes; `git diff main -- packages yarn.lock packages/sfoa-control-plane/migrations
.env.example config integrations` is empty. CREATE regression PASS.
Delivery stops at READY FOR INTEGRATED HUMAN UAT; see
[the Skill-02B implementation report](SKILL_02B_IMPLEMENTATION_REPORT.md) and
[the integrated human UAT](SKILL_02_INTEGRATED_HUMAN_UAT.md).

2026-09-14: Skill-02A adds the second business Skill, canonical
`skills/crm-record-change/`, on `feature/openclaw-crm-record-change-02a` based on
`ef6b4e25c9360727ed7e1d3737ab774f9cc08ab7`. It inherits every `crm-core` hard
rule and adds only the evidence-based `CHANGE_READY` mutation-readiness doctrine for
CREATE plus the batch CREATE safety floor. No MCP Tool, DB state, Identity Route,
governance, migration or Runtime file changes; `packages/**` is untouched. UPDATE
readiness, complete batch grouping and full outcome reconciliation were left to
Skill-02B, which has since delivered them.
Delivery stops at READY FOR HUMAN UAT; see
[the Skill-02A report](SFOA_RECORD_CHANGE_SKILL.md).

P8-07 (2026-09-09) extends latest GitHub main `5c623ef13a88f9e20e2cf897f56b213ebcb2994e`
with explicit CREATE fact provenance, bounded USER visibility dependencies,
current Salesforce display labels, synchronous collection CREATE/UPDATE and
canonical compound-intent guidance. No additional permission operation, Bulk API,
cross-call transaction, DELETE or UNKNOWN retry is introduced. See
[implementation evidence](P8-07-IMPLEMENTATION-REPORT.md) and
[ADR-0021](adr/ADR-0021-runtime-batch-orchestration.md) for current verification
and acceptance status; fixture tests do not close independent Lightning/Agent UAT.

P8-06 (2026-09-08) introduces independent WeCom channel credentials and SDK-based
identity-less global governed discovery, with no user/route/Salesforce resource.
Execution retains full user authority. See [delivery report](P8_06_WECOM_CHANNEL_DISCOVERY.md)
and [ADR-0020](adr/ADR-0020-wecom-channel-discovery.md).


2026-09-08 CREATE Record Type refinement: current USER candidates exclude Master
when at least one non-Master type is available. A single candidate loads CREATE
facts without a selection question; Master-only creation remains supported.
Explicit CREATE context selection uses the same candidates. Playbook 1.6.1 and MCP
Instructions describe this behavior; DML authorization and UPDATE/READ are unchanged.

2026-09-06 Maintainer amendment **P8-04-AMEND-006** supersedes the historical
A-01 development stop below: directly implement the production effective CREATE
context on `feature/p8-04-effective-ui-context`, base
`ac7e31942f5158f5af7ff977b4b8550e121840a4`. Permit a lightweight current MySQL UI
snapshot, Admin refresh, canonical Playbook and object-level ENFORCE (default OFF).
Independent New UI/Agent accuracy gates move to post-implementation UAT and final
acceptance; they are not waived. Target delivery is READY_FOR_UAT, not COMPLETE.

P8-04 implementation now supplies deterministic effective CREATE fields, normalized
current MySQL snapshots (migration 012), manual Admin refresh, per-object modes,
P7 UI context/provenance evidence and canonical Playbook 1.6.0. Default OFF; no
live object was enabled by this delivery. See [implementation report](P8-04-IMPLEMENTATION-REPORT.md),
[ADR-0019](adr/ADR-0019-effective-create-ui-context.md) and [real UAT checklist](P8-04-UAT.md).
P8-04 remains **IMPLEMENTED — PRE-UAT**. HOTFIX01 restores complete legacy
response transparency and isolates SHADOW work; see
[HOTFIX01 report](P8-04-HOTFIX01-REPORT.md) for gates and UAT limitations.
Known unsupported UI criteria/entry points remain explicit conservative fallbacks;
P8-04 is not COMPLETE and no real accuracy percentage is claimed.

The following A-01 entry is historical evidence:

P8-04 has its scoped authoritative plan in
[`P8-04-DYNAMIC-FORMS-BASELINE.md`](P8-04-DYNAMIC-FORMS-BASELINE.md), based on
`feature/managed-platform-user-lookup-fallback` at
`f60a134715d639b8129af0f3160549d52dec210d` (not main). The 2026-09-06 delivery
authorizes A-01 read-only feasibility evidence only. A-01 is **COMPLETE — BLOCKED**:
metadata shapes and lightweight USER facts were obtained, but actual CREATE
activation precedence and the mandatory same-RT/different-USER golden remain
unverified; see [A-01 evidence](P8-04A-01-FEASIBILITY-EVIDENCE.md).
HOTFIX01 broadens the route inventory to all six enabled routes / four Profiles,
verifies four real USER representatives, closes the explicit App-context contract,
and replaces public detailed evidence with minimal aliased fixtures. Independent
New UI ground truth and the mandatory same-RT Golden remain blocked; manual
capture is documented in `P8-04A-01-GOLDEN-CAPTURE.md`. No A-02 work is authorized.
Existing P8 Page Layout CREATE,
managed lookup fallback, identity, P7, DML and Agent behavior remain unchanged;
no Shadow runtime or ENFORCE is authorized by this baseline entry.

`P7-01 = COMPLETE; P7-02 = COMPLETE; P7-03 = COMPLETE; P7-04 = COMPLETE; P7-05 = COMPLETE; P7-06 = COMPLETE; P7-07 = IMPLEMENTED / AWAITING MAINTAINER FINAL REVIEW; P7-08 = COMPLETE; P7-09 = COMPLETE`

## Current status

`P0 = FINAL ACCEPTED; P1 = FINAL ACCEPTED; P2 = FINAL ACCEPTED; P2-CLOSURE HOTFIX01 = PASS; P3-CLOSURE HOTFIX01 = PASS; P3-CLOSURE HOTFIX02 = PASS; P3 = FINAL ACCEPTED; P4 = FINAL ACCEPTED; P5 = FINAL ACCEPTED; P6 implementation is present on main at c849e577; P6 REAL-AGENT EVALUATION = READY / NOT STARTED; P7-01 = COMPLETE; P7-02 = COMPLETE; P7-03 = COMPLETE; P7-04 = COMPLETE; P7-05 = COMPLETE; P7-06 = COMPLETE; P7-07 = IMPLEMENTED / AWAITING MAINTAINER FINAL REVIEW; P7-08 = COMPLETE; P7-09 = COMPLETE`

Maintainer direction completed P6-ID-01 USER_BOUND credentials and P6-ID-02 Buntu identity, then authorized P6-Agent-01 and P6-DML-01. Git history confirms that implementation is now present on latest `main` commit `c849e577`; this is a repository fact and does not rewrite any historical Gate result. Maintainer review subsequently completed P7-01 through P7-06 and authorized P7-07. P7-07 is implemented awaiting Maintainer final review. The 2026-09-01 Maintainer direction explicitly authorized P7-08 as a local Agent-native Skill/toolkit under ADR-0017; P7-08 is COMPLETE following HOTFIX01, which fixed the `.gitignore` `lib` delivery defect and added the `skill:delivery` / `skill:smoke` trackability and clean-clone gates; HOTFIX02 then hardened `skill:smoke` to rebuild from committed `HEAD` bytes via `git archive` rather than working-tree files, closing the reproducibility gap.

The 2026-09-01 P7-09 lifecycle change is accepted under ADR-0018. USER and DIAGNOSTIC RequestScopes now own lazy Promise-memoized Salesforce providers. Scope/server composition, `initialize`, `tools/list`, Resources, Prompts, unchanged official `get_username`, `get_agent_playbook`, and `get_record_links` create zero Salesforce Connections; actual SOQL/DML/context/Diagnostic execution creates one fresh role-bound Connection for that request. Route resolution, Control Plane snapshot, identity sources, Tool/DML policy, P7 evidence, official Tool contracts, and Agent guidance are unchanged. No process-level token/Connection cache exists. P7-09 HOTFIX01 (2026-09-02) replaced the implicit `hostOwnedArguments.includes('usernameOrAlias')` Connection heuristic with an explicit `requiresSalesforceConnection` boolean on each remote Tool contract, aligned the DML lazy-auth failure onto the DML output contract, and pinned Tool `durationMs` to end-to-end latency including lazy auth/connection.

P6-Agent-01/P6-DML-01 add no business-object workflow, prompt database/editor/history, generic default/constant engine, permission replica, Dynamic Forms evaluator, runtime form engine, DELETE, managed-field cache, or identity override. Dynamic Forms evidence is `NOT_AVAILABLE`. Strict `PLATFORM_USER_LOOKUP` and CREATE-only `AI_CREATED_MARKER=true` retain server precedence. The opt-in CREATE-only `PLATFORM_USER_LOOKUP_FALLBACK` preserves explicit client values and otherwise reuses the platform Lookup; migrations 010/011 preserve existing rows and forbid fallback UPDATE scope. Playbook 1.5.1 distinguishes required CREATE clarification from optional omission and retains minimum UPDATE mutation. `get_record_links` accepts no host and makes no Salesforce API call; it uses only the configured credential-free HTTPS origin `SFOA_LIGHTNING_BASE_URL` and never falls back to `Connection.instanceUrl`. Pre-dispatch managed-field failures are `FAILED`; `MCP_DML_OUTCOME_UNKNOWN` remains post-dispatch and non-auto-retry across every distribution surface.

P5-Closure HOTFIX01 provisioned and migrated the real local MySQL application/test databases, completed non-force idempotent bootstrap, removed the runtime CWD/root assumption, started the real MCP/Admin/Web stack, and passed changed-code lint, builds, unit/integration tests, MySQL runtime governance, Admin security, mocked browser workflow, and non-mocked Browser-to-Admin-API-to-MySQL E2E. Durable runtime/Admin audit, database-outage fail-closed behavior, dynamic Tool/DML changes, unknown Tool denial, and mutation-audit failure semantics have direct evidence in `TEST_MATRIX.md` and `P5_FINAL_REPORT.md`.

The later final live closure configured a real independent Diagnostic account without committing its identifier or credentials. Real Admin verification and the formal P4 validator passed fresh JWT identity, Tooling API, official metadata retrieval, bounded context, CWD restoration, exact cleanup, USER/DIAGNOSTIC execution boundaries, and durable audit. The complete P5 aggregate Gate then passed again. `P5_FINAL_ACCEPTANCE_CLOSURE.md` supersedes the historical PARTIAL reports and ADR waiver record. P7 authority, phase boundaries, and redlines now live in `P7_END_TO_END_AUDIT_BASELINE.md`.

The repeatable Closure Harness completed Fresh JWT, direct `@salesforce/core` identity, Direct SOQL, official `run_soql_query`, official `retrieve_metadata` for one real CustomObject, temporary workspace cleanup, and CWD restoration. CLI v2 JWT/query cross-check also passed. The maintainer accepted P0-Closure and authorized P1 on 2026-08-22. P0 commits `32469cd`, `d90163f`, and `e80d9fd` were fast-forwarded to `main` without squashing before `feature/p1-request-scoped-identity` was created.

The maintainer had supplied `SECOND_TEST_USER`, but the P0-Closure configuration loader did not read it. Therefore the historical P0 matrix statement "`SECOND_TEST_USER` not supplied" was inaccurate as an input statement while remaining accurate that the second user was not exercised by P0. Historical reports are not rewritten to imply a test that did not occur. The P1 configuration now explicitly consumes `SECOND_TEST_USER`, constructs the second route, and the mandatory real two-user Gate passed.

The maintainer accepted P1 as `PASS / COMPLETE` on 2026-08-22 and authorized P2 Remote MCP Runtime & Tool Governance. The required P1 build, 22/22 tests, strict lint, and live two-user validation were rerun successfully on the accepted P1 branch before merge to `main`.

P1 was fast-forwarded without squashing to `main` at commit `3d35ef6` and pushed before `feature/p2-remote-runtime-governance` was created from that updated `main`. P2 preserves P1 identity routing and adds a separate production HTTP host, minimal internal Bearer client authentication, registration-time Tool governance, remote schema adaptation where the public Provider API permits it, request bounds/timeouts, graceful shutdown, and remote-client contracts. P2 remains read-only and database-free.

P2 completed on its dedicated feature branch. The production Host, authentication/order boundary, default-deny Tool governance, remote schema facade, health/readiness, request bounds/timeouts, graceful shutdown, A/B identity isolation, 50-request load, official SDK Client, project-local Inspector, official Tool, and P0/P1/root regressions all passed. P2 modifies zero official Salesforce TypeScript files and adds no CLI/database/cache/DML dependency. P3 remains prohibited until maintainer review accepts this Gate.

P2 Closure HOTFIX01 removes open-ended upstream schema inheritance before maintainer acceptance. The executable catalog now contains the audited dx-core Provider/package/API baseline, all 13 Tool name/ReleaseState/input-requiredness/output-schema contracts, and explicit host/Agent ownership for the three remote-compatible Tools. A real public-Provider compatibility Gate reports unrelated drift as `UPSTREAM_REVIEW_REQUIRED`; enabled contract drift fails startup with `MCP_UPSTREAM_TOOL_CONTRACT_DRIFT`. New Tools, classifications, Providers, and fields remain default-deny. P2 defaults, request identity authority, official `Tool.exec()`, read-only scope, and dependency boundaries are unchanged.

The maintainer accepted P2 and P2 Closure HOTFIX01 and authorized P3 on 2026-08-22. The accepted P2 branch was clean, its latest commit `f532c8a` matched `origin/feature/p2-remote-runtime-governance`, `validate:upstream` passed with zero drift, and the P2 targeted suite passed 18/18 immediately before entry. P2 was then fast-forwarded without squashing to `main`, pushed, and `feature/p3-generic-dml-allowlist` was created from the updated `main`.

P3 is complete on its dedicated branch and awaits maintainer review. The SFoA-owned Provider exposes only `create_record` and `update_record`, consumes the existing request-scoped `OrgService`/Connection, and checks a strict startup-loaded Object-by-Operation JSON policy before the pinned SDK calls Salesforce. Missing/empty policy denies all; invalid/duplicate/DELETE/unknown configuration fails closed. Live SFoA validation proved successful User A CREATE/UPDATE, User B request routing with native validation and record-authorization denial preserved, forged body identity resistance, native required-field failure, zero Connection reuse, and validator cleanup of exactly 2/2 recorded IDs. No DELETE/UPSERT/bulk/arbitrary REST Tool, field policy engine, database, Redis, cache, pool, CLI runtime, official Tool copy, or official Salesforce TypeScript patch was added.

Maintainer review accepted the P3 architecture and required only P3-Closure HOTFIX01 before final acceptance. The Closure distinguishes explicit structured Salesforce rejection from an ambiguous post-dispatch outcome. A returned Salesforce failure remains `MCP_SALESFORCE_DML_FAILED`; a DML Tool timeout, transport interruption, or SDK rejection without reliable structured Salesforce rejection evidence returns `MCP_DML_OUTCOME_UNKNOWN` with an explicit no-automatic-retry/read-before-retry instruction. Deterministic late-completion tests prove one invocation and zero automatic retry for CREATE and UPDATE. No idempotency store, retry queue, External ID, UPSERT, DELETE, database, Redis, token cache, or Connection cache was added.

Cross-layer review then found that the outer HTTP deadline could expire after SDK dispatch but before the DML Tool deadline. P3-Closure HOTFIX02 adds one minimal request-owned mutation state and marks it immediately before the public SDK CREATE/UPDATE call. An outer request timeout remains `MCP_REQUEST_TIMEOUT` while that state is not started, but becomes `MCP_DML_OUTCOME_UNKNOWN` after mutation start. Defaults are now request 180000 ms and Tool 120000 ms; startup rejects request timeout less than or equal to Tool timeout. The state is not a ledger or idempotency key, and the Host adds no retry, replay, persistence, or P4 capability.

The maintainer final-accepted P3 and authorized P4 on 2026-08-23. Immediately before the transition, the clean P3 branch passed Provider tests 17/17, Host tests 18/18, `validate:upstream` with zero drift, and strict lint for all five SFoA TypeScript workspaces. P3 was then fast-forwarded without squashing to `main` at `4c3a45e`, pushed to `origin/main`, and `feature/p4-diagnosis-runtime-context` was created from that exact commit. P4 begins audit-first: no diagnosis or runtime-context capability is treated as implemented until the official Provider and live SFoA capability audits support an ADR decision.

P4-00 then initialized the actual pinned dx-core and Code Analyzer Providers, inspected their executable contracts and filesystem behavior, live-ran official metadata retrieval, and exercised SFoA API 67.0 REST/GraphQL UI API for both users. ADR-0009 selected unchanged official `run_soql_query` and `retrieve_metadata` as internal primitives, REST UI API for record-action facts, no production GraphQL dependency, and no remote Code Analyzer because its installed absolute-path/durable-result contracts are incompatible with stateless request workspaces.

P4 implementation adds the private `@sfoa/mcp-provider-sfoa-context` workspace and three independently enabled read-only Tools. `get_record_action_context` is fixed to USER. `run_diagnostic_tooling_query` and `get_metadata_component_context` are fixed to a server-owned `SFOA_DIAGNOSTIC_USERNAME`, fail startup when enabled without that setting, and cannot receive client identity/role/token/URL/filesystem authority. Each call uses a fresh Connection/workspace; no cache, pool, database, Redis, snapshot, evidence graph, form engine, permission replica, rule interpreter, lookup engine, or mutation was added.

Final USER live evidence passed for both routes at API 67.0 with distinct Connections, identity mismatch 0, reuse 0, and exact workspace cleanup 2/2. All unit/protocol/security Gates, P0–P3 live regressions, original stdio, Inspector, upstream compatibility, Git Bash root build, full root tests, and six SFoA changed-code lints passed. The real fixed-DIAGNOSTIC Tooling and metadata evidence chain is `NOT TESTED` because `SFOA_DIAGNOSTIC_USERNAME` is absent. P4 therefore retains its historical recorded result `PARTIAL`; mocks are not accepted as live evidence.

Maintainer review subsequently accepted the P4 implementation and issued an explicit Phase-Gate waiver: the external-credential live diagnostic Gate is deferred, and P5 development is authorized. Before P5 final acceptance, the P4 live diagnostic closure must be attempted again and its evidence recorded. P5 implementation may complete without that credential, but P5 must remain `PARTIAL` unless the real diagnostic Tooling/metadata chain passes. Any implementation defect found by the live closure belongs to P5 Closure and requires the affected P4/P5 Gates to be rerun. ADR-0010 records this waiver without rewriting the historical P4 `PARTIAL` result.

The accepted P4 branch, including ADR-0010, was fast-forwarded without squashing to `main` at `e6ae8d5` and pushed to `origin/main`. `feature/p5-admin-control-plane` was created from that exact updated commit. ADR-0011 establishes the P5 persistence and Admin security architecture before product implementation begins.

## P0 acceptance decisions

The authoritative evidence and answers are maintained in `P0_FINAL_REPORT.md`. Accepted P0 decisions are:

- Build the remote host as an SFoA-owned composition layer over official provider packages.
- Do not turn the upstream stdio command's process-scoped `--orgs` cache into the remote authorization boundary.
- Keep official Tools unchanged in P0.
- Address global `process.chdir()` safely at the host boundary before concurrent remote use.
- Treat `retrieve_metadata` as a DX project/filesystem operation, not a pure metadata read API.
- Retain the full-history repository and use **FULL FORK + EXTENSION**, with zero official TypeScript patches in P0.
- Add Streamable HTTP through public Provider composition; the P0 initialize/list/call Gate passed.
- Classify Salesforce DX MCP as a **PARTIAL** long-term Runtime Base: reuse Providers/Tools, not the unchanged process-scoped host for shared remote users.
- Use `Node.js -> JWT/OAuth -> @salesforce/core -> AuthInfo/Connection -> official Provider` in production. Salesforce CLI is a development diagnostic/cross-check only and is not a production dependency.
- Require no database in P0/P0-Closure. P1 starts behind an `IdentityRepository` interface and may use an in-memory/local test mapping for the routing POC; persistence must not block request-scoped identity isolation.
- Pin and independently regress the verified Provider version sets in `PROVIDER_COMPATIBILITY.md`; never depend on accidental Yarn resolution.
- Normalize lint as `UPSTREAM_LINT_BASELINE = KNOWN UPSTREAM DEBT` plus `SFOA_CHANGED_CODE_LINT = PASS`.
- Close P0 live compatibility as PASS: Fresh JWT, Identity Match, Direct SOQL, official SOQL, official CustomObject Metadata, and CWD boundary restoration all passed. The official Tool's CWD side effect remains a P1/P4 concurrency risk because the Harness, not the official Tool, restored it.

## P0 result

`PASS`

- PASS: environment runtimes, full-history clone, original P0 install/build/test baseline, fresh SFoA JWT, direct Connection/Identity, Direct SOQL (5 rows), official `run_soql_query` (5 rows), official `retrieve_metadata` for a real CustomObject (135 files), temporary-workspace lifecycle, CWD boundary restoration, CLI v2 JWT/query cross-check, original stdio initialize/list/call regression, Streamable HTTP regression, auth/provider architecture audit, Provider compatibility baseline, Closure Harness tests (9/9), and SFoA changed-code lint.
- KNOWN UPSTREAM DEBT: repository-wide lint reproduces 47 existing code-analyzer errors; no SFoA change is among them.
- NOT TESTED: second-user request isolation and optional additional Metadata types (ValidationRule, Flow, ApexClass/ApexTrigger, Layout, FlexiPage); these are not P0 closure requirements.
- Official Salesforce TypeScript files modified: 0. Upstream-tracked integration files modified: `.gitignore` only.

## P1 scope (complete)

1. Define authenticated request context (`platformUserId`, correlation ID, immutable workspace reference).
2. Define an `IdentityRepository` interface and implement an identity resolver from platform user to configured Salesforce username and JWT material reference. An in-memory/local test mapping is sufficient for the P1 runtime POC.
3. Implement a request-scoped `OrgService`/connection factory; never accept an arbitrary username from Tool arguments.
4. Build provider Tool instances per stateless HTTP request or equivalent isolated execution scope.
5. Wrap Tool execution with a working-directory isolation strategy; the P1 minimum is a global mutex plus restore, with child-process isolation evaluated for metadata/concurrency.
6. Add positive, negative, cross-user, concurrent, token-expiry, and no-route tests.
7. Record the final routing choice and evidence in accepted ADR-0003 before implementation is declared complete.
8. Reserve `ConnectionRole = USER | DIAGNOSTIC` in request/connection contracts. P1 implements only `USER`. A fixed Diagnostic Integration User is deferred to P4 and must never execute business SOQL, record query, CREATE, or UPDATE.

P1 explicitly excludes the production DML provider, production Admin UI, complex policy engine, database-first redesign, and Redis. A persistent database is added only when routing management or Admin configuration actually requires it; it must not block the request-scoped runtime POC. P1 production/runtime tests must not depend on the local Salesforce CLI Auth Cache.

## P1 result

`P1 = PASS`

- Two real routes were created from `SALESFORCE_USERNAME` and the now-consumed `SECOND_TEST_USER`; both completed fresh JWT and `Connection.identity()` with exact route matches.
- The stateless P1 HTTP host exposed exactly the unchanged official `get_username`, `run_soql_query`, and `retrieve_metadata` Tools. Official identity and read-only SOQL calls passed for A and B.
- A→B and B→A forged usernames were blocked with `MCP_IDENTITY_CONTEXT_MISMATCH` before JWT/Connection creation for the forged target. Unknown and missing platform users were denied without fallback.
- Twenty interleaved requests completed with `Identity Mismatch = 0`, `Cross User Leak = 0`, and `Connection Reuse = 0`.
- Two concurrent official metadata calls serialized through the exclusive CWD guard, used distinct temporary DX workspaces, restored process CWD, and cleaned all request roots.
- `@sfoa/identity-runtime` build, 22/22 tests, and strict TypeScript lint passed. Root build and full workspace tests passed; original stdio, P0 Streamable HTTP, and P0 live runtime regressions also passed.
- Repository-wide lint still stops on 47 unchanged official code-analyzer errors: `UPSTREAM_LINT_BASELINE = KNOWN UPSTREAM DEBT`. `SFOA_CHANGED_CODE_LINT = PASS`.
- Salesforce CLI runtime dependency: none. Database/Redis/cache/pool dependency: none. Official Salesforce TypeScript files modified by P1: 0. Root `package.json`, `yarn.lock`, and `.env.example` were unchanged by P1.

P1 has received maintainer review and is accepted. P2 was implemented only on the dedicated branch created from updated `main`.

## P2 result

`P2 = PASS / COMPLETE — MAINTAINER ACCEPTED`

- `@sfoa/mcp-server` provides configurable stateless Streamable HTTP with safe loopback defaults and explicit LAN enablement.
- Internal Bearer authentication uses timing-safe digest comparison. Missing/wrong Bearer, missing/unknown platform identity, and Host/Origin/body rejection occur before unintended Salesforce JWT creation.
- `tools/list` defaults to exactly `get_username` and `run_soql_query`. Unknown, mutation, admin, local-development, and incompatible Tool configuration fails startup. `retrieve_metadata` remains available but disabled by default.
- `RemoteToolFacade` hides/injects authoritative `usernameOrAlias` and request `directory`; unchanged official `Tool.exec()` remains the implementation.
- Real User A/B initialize, official get_username/SOQL, and bidirectional body-argument forgery resistance passed.
- Fifty interleaved real requests completed with identity mismatch, cross-user leak, workspace leak, cleanup failure, Connection reuse, and error count all equal to zero.
- Latest p50/p95: load 1048.34/1147.25 ms; initialize 1354.90/1673.39 ms; tools/list 626.00/853.42 ms; get_username 1042.83/1147.25 ms; SOQL 952.72/1075.28 ms; JWT/Connection 872.98/1083.08 ms. No token/Connection cache was justified or added.
- Request body 413, request timeout 504, Tool-level timeout, response cleanup, graceful drain, and SIGTERM hook passed automated tests. Timeout does not claim Salesforce server-side cancellation.
- Project-local MCP Inspector 0.15.0 passed initialize, enabled-only tools/list, and tools/call for both users.
- P2 tests 10/10, strict lint, root build, root full tests (394.13 s), P1 22/22/live, P0 9/9/live, P0 HTTP POC, and original stdio passed.
- Root lint reproduced exactly 47 unchanged official code-analyzer errors and no SFoA error: `UPSTREAM_LINT_BASELINE = KNOWN UPSTREAM DEBT`; `SFOA_CHANGED_CODE_LINT = PASS`.
- Salesforce CLI runtime dependency: none. Database/Redis/token-cache/Connection-pool dependency: none. Official Salesforce TypeScript modifications: 0. Root manifest/lockfile modifications: 0.
- P2 Closure HOTFIX01 exact dx-core inventory Gate passed with nine GA Tools and zero drift; unknown Tool, added field, removed host field, removed Agent field, optionality change, ReleaseState change, exact remote schema, and identity-forgery tests passed.
- Final HOTFIX regression evidence: P2 18/18, P1 22/22/live, P0 9/9/live, P0 HTTP 1/1, Inspector, original stdio, root build, root tests, and SFoA changed-code lint passed. Root lint reproduced exactly 47 unchanged official code-analyzer errors as `KNOWN UPSTREAM DEBT`.

## P3 scope (complete)

1. Complete the P3-00 official capability audit before implementing a new Provider: current pinned DX MCP Provider, Salesforce Hosted `platform/sobject-mutations`, then the pinned public `@salesforce/core` Connection API.
2. Expose two separate SFoA-owned generic Tools for CREATE and UPDATE only; DELETE, UNDELETE, UPSERT, MERGE, Bulk DML, arbitrary REST, and Apex mutation substitutes are structurally absent.
3. Apply strict `Object x Operation` governance from a human-readable environment/local JSON configuration. Missing or empty configuration denies all; invalid, duplicate, DELETE, or unknown operations fail closed.
4. Reuse the authenticated P1/P2 request scope and fresh Connection. Tool input cannot select `platformUserId`, username, instance URL, token, directory, API version, operation, or REST path.
5. Let Salesforce remain the sole authority for CRUD, FLS, sharing, validation, required fields, lookup filters, Flow, and Trigger behavior. P3 adds no field permission engine.
6. Register only the explicitly approved SFoA CREATE/UPDATE Tools. Official mutation, deploy, admin, local-development, and unknown Tools remain unavailable regardless of classification.
7. Add unit, protocol, identity-isolation, live Salesforce, cleanup, and P0/P1/P2 regression evidence. Any unavailable external permission condition remains `NOT TESTED`, never inferred as PASS.

P3 remains database-, Redis-, token-cache-, Connection-pool-, Salesforce-CLI-runtime-, Admin-UI-, and DELETE-free. The completed Gate received maintainer final acceptance before P4 began.

## P3 result

`P3 = PASS / COMPLETE — MAINTAINER FINAL ACCEPTED`

- P3-00 found no reusable generic CREATE/UPDATE Tool in the actual pinned dx-core Provider. Salesforce Hosted `platform/sobject-mutations` is not an embeddable Provider for the accepted request-scoped Connection architecture and its SFoA availability is not proven. ADR-0008 selects the pinned public `Connection.sobject().create()` / `update()` surface.
- `@sfoa/mcp-provider-sfoa-dml` implements exactly two one-record Tools. The Agent cannot select identity, instance URL, token, directory, operation, API version, or REST path; UPDATE keeps `recordId` separate and rejects `fields.Id`.
- `MCP_DML_ALLOWLIST_JSON` is a strict JSON array. Missing, blank, and `[]` deny all; unknown object/pair denies at execution; invalid JSON, duplicate object/operation, DELETE, and unknown operation fail startup.
- P3 Tool visibility requires both the exact Tool name in `MCP_ENABLED_TOOLS` and a matching configured operation. The accepted P2 official Tool classification policy was not broadened; deploy/admin/other mutation Tools remain denied.
- Provider tests passed 12/12 and P3 Host tests passed 8/8. The unchanged P2 suite remained 18/18.
- Live `tools/list` was exactly `create_record`, `update_record`. User A completed real CREATE and UPDATE. User B reached Salesforce through B's Connection and preserved `FIELD_CUSTOM_VALIDATION_EXCEPTION`; B UPDATE against the validator-owned A record preserved `INSUFFICIENT_ACCESS_OR_READONLY`. A separate invalid CREATE preserved `REQUIRED_FIELD_MISSING` as `MCP_SALESFORCE_DML_FAILED`.
- Live forgery, zero-Connection-reuse, and cleanup Gates passed. The validation harness deleted only the two IDs it recorded from that run; cleanup was 2/2 with zero failure and no DELETE Tool.
- P2 live A/B and 50-request load, P1 22/22 and live A/B, P0 9/9 and live metadata/SOQL, P0 HTTP 1/1, project-local Inspector, original stdio, root build, and root full tests passed.
- Root lint reproduced exactly 47 unchanged official code-analyzer errors and zero warnings: `UPSTREAM_LINT_BASELINE = KNOWN UPSTREAM DEBT`; every SFoA strict TypeScript lint passed.
- Official Salesforce TypeScript modified: 0. Official Tool copied/reimplemented: 0. Root `package.json` changed: 0. `yarn.lock` changed: 0. Database/Redis dependencies added: 0.

## P3 Closure HOTFIX01 result

`P3-CLOSURE HOTFIX01 = PASS`

- `MCP_SALESFORCE_DML_FAILED` now requires deterministic `SaveResult.success === false` or reliable structured Salesforce rejection evidence; safe Salesforce code/message/fields remain bounded and redacted.
- `MCP_DML_OUTCOME_UNKNOWN` covers DML Tool timeout and mutation execution exceptions without reliable rejection evidence. Its Tool result says the commit state is unknown, prohibits automatic retry, and directs the Agent to verify through an independent read.
- `create_record` and `update_record` descriptions explicitly state non-idempotence, no automatic retry after unknown outcome, read-before-retry, and user disclosure when state cannot be confirmed. `idempotentHint` remains `false`.
- Provider tests passed 16/16 and P3 Host tests passed 10/10, including transport failure, CREATE/UPDATE timeout, late CREATE completion, one invocation, zero retry, structured output, and correlation/identity log fields.
- P3 live, P2 18/18 and live A/B/50-load, P1 22/22/live, P0 9/9/live, P0 HTTP, original stdio, Inspector, upstream compatibility, root build/tests, and all SFoA changed-code lint passed. Root lint reproduced exactly 47 unchanged official code-analyzer errors as `KNOWN UPSTREAM DEBT`.
- Official Salesforce TypeScript modified: 0. Root manifest/lockfile modified: 0. Database/Redis/idempotency/retry/UPSERT/DELETE additions: 0. P4 remains unstarted.

## P3 Closure HOTFIX02 result

`P3-CLOSURE HOTFIX02 = PASS`

- Each HTTP POST owns a `MutationRequestState`; the DML Provider sees only a small `MutationExecutionObserver` and remains independent of HTTP implementation details. CREATE/UPDATE mark the request immediately before their SDK calls, after local input, allowlist, identity, Connection, and SObject preparation.
- Outer request timeout after mutation start returns HTTP 504 JSON-RPC `MCP_DML_OUTCOME_UNKNOWN` with `retryable:false` and explicit no-retry/read-before-another-mutation guidance. Timeout before start and read-only request timeout remain `MCP_REQUEST_TIMEOUT`.
- Defaults are `MCP_REQUEST_TIMEOUT_MS=180000` and `MCP_TOOL_TIMEOUT_MS=120000`; configuration and direct server startup fail closed with `MCP_RUNTIME_CONFIGURATION_INVALID` when request timeout is less than or equal to Tool timeout.
- Pinned JSforce 3.10.13 source and a regression contract test confirm default retries are only GET/PUT/HEAD/OPTIONS/DELETE; CREATE POST and UPDATE PATCH have zero default transport retry. JSforce is not patched or forked.
- Final P3 Provider tests passed 17/17 and P3 Host tests passed 18/18. Request/Tool/network timeout and late CREATE/UPDATE fixtures all invoked the mutation exactly once. Unknown/off-limits Tools never marked mutation start; client disconnect after start logged UNKNOWN at the transport layer without replay.
- P3 live, P2 18/18 and live A/B/50-load, P1 22/22/live, P0 9/9/live, P0 HTTP, original stdio, Inspector, upstream compatibility, root build/tests, and all five SFoA strict TypeScript lints passed. Root lint reproduced exactly 47 unchanged official code-analyzer errors / 0 warnings as `KNOWN UPSTREAM DEBT`.
- Official Salesforce TypeScript modified: 0. JSforce patched: NO. Root manifest/lockfile modified: 0. Database/Redis/idempotency/retry/UPSERT/DELETE/P4 additions: 0.

## P4 scope (implemented; live diagnostic chain pending)

1. Audit the actual pinned official Providers, Tool inventory, ReleaseState, result shape, filesystem/service requirements, and request-workspace compatibility before adding any context implementation.
2. Validate the live SFoA API version and REST UI API Object Info, Create/Edit Layout, Create Defaults, record-type-aware Picklist, and optional GraphQL UI API support with request-scoped USER Connections.
3. Record the reuse/adapter/minimal-extension decision in ADR-0009 before implementation. Official `run_soql_query`, `retrieve_metadata`, and Code Analyzer implementations must not be copied.
4. Implement a server-owned, request-scoped DIAGNOSTIC route only for explicitly enabled read-only metadata/Tooling capabilities. Agent schemas must not expose identity, credential, role, token, instance, API-path, or filesystem authority.
5. Add only deterministic evidence/context Tools proven necessary by the audit. `get_record_action_context` must use the USER Connection and preserve separate API/layout requiredness, action editability, Salesforce defaults, record-type-aware picklists, coverage, warnings, and explicit truncation.
6. Keep diagnosis reasoning, missing-information decisions, optional-field selection, user dialogue, and error explanation in the LLM. P4 adds no Salesforce permission replica, Runtime Form Engine, Evidence Graph, Metadata Snapshot, rule interpreter, Lookup Engine, database, Redis, cache, pool, or new mutation.
7. Complete unit, protocol, authorization, identity-isolation, live SFoA, cleanup/CWD, performance-observation, Inspector, stdio/HTTP, P0-P3 regression, root build/test, and changed-code lint Gates. Unavailable live evidence is `NOT TESTED`, never inferred as PASS.

P4 originally could not authorize itself to enter P5. Maintainer review later accepted the implementation and explicitly authorized P5 development through the ADR-0010 Phase-Gate waiver; the live diagnostic closure remains mandatory before P5 final acceptance.

## P4 result

`P4 = PARTIAL`

- Actual official Provider audit: PASS. DxCore returned 13 Tools/nine GA; `run_soql_query` and `retrieve_metadata` are reused unchanged. Official metadata live audit returned status text only and wrote 137 request-workspace files, proving the same-request bounded wrapper is necessary.
- Actual Code Analyzer remote-compatibility audit: PASS as a decision, with result `NOT REMOTE COMPATIBLE`. Its absolute client targets, durable local project, and process-global temp result path are not exposed or rewritten.
- Live UI API 67.0 audit: Object Info, Create/Edit Layout, Create Defaults, record-type Picklists/dependencies, and GraphQL `recordLayouts` PASS. REST is the runtime surface; GraphQL is NOT REQUIRED.
- P4 Provider tests: 10/10. P4 Host tests: 7/7. Identity Runtime tests: 26/26. P3 Provider/Host regressions: 17/17 and 18/18. P2 Host regression: 18/18. P0 tests: 9/9; HTTP POC: 1/1.
- Live USER record context: PASS for A/B with real distinct USER Connections, 111/79 returned fields, separate required/editable/default/picklist facts, identity mismatch 0, Connection reuse 0, and cleanup 2/2.
- Real DIAGNOSTIC Tooling query and metadata context: NOT TESTED because no `SFOA_DIAGNOSTIC_USERNAME` is configured. This is the sole key capability preventing P4 PASS.
- P3 live CREATE/UPDATE/failure/cleanup, P2 live A/B/50-load, P1 live A/B/20-concurrency, P0 live JWT/SOQL/official metadata, original stdio, project-local Inspector, and upstream zero-drift Gates: PASS.
- Git Bash root build: PASS in 106.76 s. Root full tests: PASS in 419.58 s. All six SFoA strict TypeScript lints: PASS.
- Root lint: exactly 47 errors / 0 warnings under unchanged official Code Analyzer paths, `KNOWN UPSTREAM DEBT`; no SFoA path.
- Frozen Yarn Classic install: `KNOWN UPSTREAM DEBT`. It aborted on a nested `@typescript-eslint/.../ignore` ENOENT and removed generated `.bin` entries; root source/manifest/lockfile stayed unchanged. The 513 missing ignored commands were mechanically regenerated from installed `package.json#bin` declarations before stdio/build/tests passed.
- Official Salesforce TypeScript changed: 0. Official Tool copied/reimplemented: 0. JSforce patched: 0. Root manifest/lockfile changed: 0. Database/Redis/cache/pool added: 0.

## P4 Phase-Gate waiver and P5 authorization

`P4 IMPLEMENTATION = MAINTAINER ACCEPTED`

`P4 LIVE DIAGNOSTIC CLOSURE = DEFERRED`

`P5 DEVELOPMENT = AUTHORIZED`

- Entry revalidation on the clean P4 branch passed Context Provider tests 10/10, P4 Host tests 7/7, Identity Runtime tests 26/26, `validate:upstream` with zero drift, and strict TypeScript lint for all six SFoA workspaces.
- Real fixed-DIAGNOSTIC Tooling and metadata execution remains `NOT TESTED`; no mock result is promoted to live evidence.
- P5 cannot receive final PASS until the P4 live diagnostic closure is attempted again and evidence is recorded.
- If the credential remains unavailable, P5 code may complete but the overall P5 result must be `PARTIAL`.
- If the live attempt exposes a P4 defect, P5 Closure must fix it and rerun the affected P4/P5 Gates.

## P5 scope (implemented; final live prerequisite satisfied)

1. Add an SFoA-owned Control Plane split into `packages/sfoa-control-plane`, `packages/sfoa-admin-api`, and `packages/sfoa-admin-web`.
2. Persist only SFoA governance and audit in MySQL 8.x: USER identity routes, audited Tool enabled state, Object-by-CREATE/UPDATE policy, server-owned Diagnostic configuration, allowlisted non-secret runtime settings, migrations, and durable audit.
3. Preserve `SFOA_CONTROL_PLANE_MODE=env` as the default P0-P4 compatibility path. In `mysql` mode, missing/unavailable configuration fails closed with no environment fallback.
4. Load one immutable governance snapshot per MCP HTTP request so Admin changes affect the next request without restarting the runtime. Do not cache Salesforce Connections/JWTs or introduce Redis.
5. Add a separately hosted, authenticated Admin REST API with scrypt password verification, signed expiring HttpOnly SameSite=Strict sessions, CSRF/Origin checks, login rate limiting, strict validation, optimistic locking, transactionally audited configuration writes, bounded pagination, no-store responses, and masked secrets.
6. Add the accepted React/TypeScript/Vite/Ant Design/TanStack Query/React Router Admin Console with login, dashboard, identity routes, Tool governance, DML policy, Diagnostic, audit, and system pages.
7. Add versioned migrations, idempotent environment bootstrap, MySQL integration/runtime-outage tests, Admin API/security tests, frontend tests, browser E2E, deployment/setup guidance, and a P5 final report.
8. Reattempt the real P4 DIAGNOSTIC closure through the actual P4 request-scope path before P5 final acceptance. This closure passed on 2026-08-24 without a USER fallback or mock.

P5 does not manage Salesforce CRUD, FLS, sharing, Profiles, Permission Sets, Validation Rules, Flow, Trigger, Page Layout/Record Type authorization, lookup filters, or business data. It adds no Salesforce permission replica, metadata warehouse, form/runtime-rule engine, DELETE/UPSERT/Bulk DML, Redis, token/Connection cache, OAuth server, SSO, multi-tenant framework, workflow engine, notification center, report builder, AI chat UI, or P6 evaluation work.

## P5 result

`P5 = PASS / COMPLETE — MAINTAINER FINAL ACCEPTED`

- Local MySQL 8.0.30 application/test provisioning, both migrations/checksums, seven-table schema, required indexes/constraints, and non-force idempotent bootstrap: PASS.
- MCP/MySQL runtime, A/B/missing/disabled/shared routes, next-request Tool and CREATE/UPDATE governance, unknown Tool fail-closed, DELETE/UPSERT absence, durable audit, and database outage behavior: PASS.
- Admin startup/readiness/authentication/session/CSRF/Origin/rate-limit/optimistic-lock/transaction-audit/secret safety: PASS.
- React build/unit, explicitly mocked UI workflow, and non-mocked Browser -> Vite -> real Admin API -> test MySQL E2E: PASS.
- P0–P4 independent regression, official stdio, Inspector, upstream drift, and zero official TypeScript modification: PASS.
- Real fixed-DIAGNOSTIC JWT/identity, Tooling, official metadata, bounded-context, CWD restoration, cleanup, and audit chain: PASS; formal P4 validator `overall=PASS`.
- Frozen Windows Yarn Classic/nohoist reinstall: KNOWN UPSTREAM DEBT; all P5 dependencies resolve and no SFoA gate is waived.

### P1 entry criteria — satisfied (historical)

- P0-Closure live Fresh JWT, Direct Connection, Identity Match, Direct SOQL, official SOQL, and at least one official CustomObject metadata retrieval are PASS.
- Original stdio, Streamable HTTP, and SFoA changed-code lint regressions remain PASS.
- The maintainer reviews `P0_CLOSURE_REPORT.md` and explicitly authorizes P1.

All three criteria are satisfied. The completed P1 Gate subsequently received maintainer review and P2 authorization.

## Known risks

| Risk | Impact | Current response |
| --- | --- | --- |
| Official host authorization is process-scoped | Cross-user leakage if reused naively over HTTP | P2 uses a separate Host, authenticated request Header, and fresh request-scoped Services/Connection/Tools; 50-request leakage metrics are zero |
| Official Tools call `process.chdir()` | Concurrent requests can race on global CWD | P1 shared/exclusive guard restores CWD and serializes metadata; evaluate isolated workers only from measured pressure |
| Provider registry is a static internal array | `@salesforce/mcp` is not a public embeddable host library | Consume public provider packages and build a thin host |
| Metadata retrieve requires an `SfProject` and writes files | Remote runtime needs workspace lifecycle | P1 uses one bounded disposable DX workspace per POST; avoid shared workspaces until proven necessary |
| Upstream package versions can temporarily drift from local workspaces | A local provider change may not be the provider version bundled by `@salesforce/mcp` | Pin and record resolved versions; validate packaged server separately |
| Official Tool inventory or schema drifts after upstream sync | A new/renamed Tool or field could bypass a manual mirror | Inspect the actual public Provider; fail the compatibility Gate for all drift; fail production startup when enabled contracts drift; whitelist Agent fields only |
| Yarn v1 `nohoist` is expensive on Windows | Slow clean installs and CI | Preserve Upstream policy; use cache and measure, do not migrate package manager in P0 |
| This already-open process still has the legacy Salesforce CLI PATH snapshot | CLI command may resolve 1.86.7 until terminal restart | Persistent user PATH now prefers the stable v2 shim; open a new terminal and verify v2.148.3. Production does not use CLI. |
| SFoA credentials are local-only | Credentials must remain out of Git and reports | `.env.local` is ignored; live Gates passed without persisting values or tokens |
| Upstream root lint fails in code-analyzer | Repository-wide lint Gate is red despite SFoA changed-code lint passing | Record `KNOWN UPSTREAM DEBT`; do not patch 47 unrelated official findings in P0 |
| Yarn Classic frozen reinstall hits repeatable Windows nested-link `ENOENT` errors (`brace-expansion` historically; nested `ignore` in P4) | A from-scratch reinstall is not currently reproducible in this worktree and can remove generated `.bin` shims before failing | Preserve the unchanged lockfile; restore only declared ignored command shims when needed; stdio/root build/full tests and targeted Gates passed; investigate separately from SFoA runtime correctness |
| Internal Bearer identifies a controlled MCP client, not an individual human | An untrusted client could lie in `X-Platform-User-Id` | Keep P2 internal/controlled; Dify/WorkBuddy dynamic per-user Header mapping requires client verification; a future trusted SSO gateway must overwrite the Header from authenticated claims |
| Fresh JWT/Connection adds about 0.87 s p50 / 1.08 s p95 in the latest run | Remote Agent latency and Salesforce auth traffic | Keep fresh-per-request isolation in P2; do not add a cache without sustained production evidence and a maintainer-approved identity-keyed/expiry-aware design |
| SDK or request timeout cannot guarantee Salesforce server-side cancellation | A P3 CREATE/UPDATE may commit after the Host stops waiting, and blind retry can duplicate non-idempotent work | P3-Closure HOTFIX01 covers Tool/SDK ambiguity; HOTFIX02 carries the same UNKNOWN/no-retry contract across the outer request boundary using request-local dispatch awareness. A disconnected client cannot receive the response, so the Host logs UNKNOWN and never replays. No retry/idempotency machinery is added. |
| Diagnostic Integration User lifecycle is external to the runtime | Disabled/rotated credentials can make later live diagnosis unavailable | Keep the fixed account distinct from every USER route, maintain only the minimum Salesforce read permissions, and rerun Admin/P4 live verification after credential or permission changes |
| Admin authentication is a configured bootstrap administrator rather than SSO/RBAC | Public exposure would exceed the accepted P5 trust boundary | Keep Admin API/Web private behind the approved HTTPS reverse proxy; a broader identity system requires a later Maintainer-authorized phase |
| Admin Web emits a production chunk-size warning | Initial page download may be larger than ideal | Build/runtime are accepted; measure real operator performance before introducing route-level splitting |
| Payload capture could confuse a logical Tool result with transport delivery | A generated success could be misreported as delivered after client disconnect | P7-06 retains logical `responseSummary` separately, records actual MCP wire prefix, and marks `finish` only as `RESPONSE_FINISHED` with `clientReceiptConfirmed=false`; close-before-finish is `CLIENT_DISCONNECTED` |
| A future process-global current Audit/Collector could cross users under concurrency | Any cross-Audit leak is a blocking security defect | P7-02 uses request-bound Context and passed 100-way zero-leak; P7-03 must retain this boundary and pass the 50/100/200 full-pipeline Gates |
| Payload evidence and new indexes can increase MySQL storage/write cost | Unbounded capture or over-indexing could harm normal Audit list latency | Cap stored payload at 256 KiB, keep it in a separate table, derive counts, use only reviewed query-driven indexes, and implement retention later from the master row |
| Migration 005 alters and backfills the existing Audit ledger | A large production ledger may hold metadata locks or make deployment rollback operationally expensive | Migration is additive and tested from P6/empty schemas; operators must size/back up the production table and schedule the DDL before rollout rather than editing historical migrations |
| Asynchronous Audit persistence may fail or saturate resources | Snapshot loss is possible under Queue Full/DB failure, but Tool results must not change | Capacity-1000 non-blocking Queue, background retry/drop, dedicated two-connection pool, health metrics, and fail-open Gates are mandatory |

## Open questions after P4/P5 closure

- Which trusted platform claim will a future SSO/reverse-proxy layer map to `platformUserId` when the runtime is opened beyond controlled clients?
- Will Salesforce publish an embeddable generic mutation Provider, or prove Hosted MCP availability and request-identity compatibility for Salesforce on Alibaba Cloud, such that ADR-0008 should be revisited?
- Do sustained post-P2 production measurements—not this validation sample—ever justify an identity-keyed, expiry-aware Connection cache?

## Baseline change history

| Version | Date | Change |
| --- | --- | --- |
| P0-BL-1.0 | 2026-08-22 | Established project vision, non-goals, Upstream policy, technology baseline, phases, Gates, P1 draft scope, risks, and open questions. |
| P0-BL-1.1 | 2026-08-22 | Closed locally runnable P0 work as PARTIAL PASS; recorded build/test/protocol/HTTP passes, Upstream lint failure, expired SFoA authorization, final fork/extension decision, and P1 review boundary. |
| P0-BL-1.2 | 2026-08-22 | Associated the local `origin` remote with the supplied company GitHub repository and made `origin/main` the project branch tracking target. |
| P0-BL-1.3 | 2026-08-22 | Added P0-Closure Harness and user test flow; normalized lint debt, established exact Provider baselines, removed CLI/database from production/P0 assumptions, moved the second-user Gate to P1, and retained PARTIAL PASS pending live SFoA inputs. |
| P0-BL-1.4 | 2026-08-22 | Completed live SFoA JWT, identity, Direct/official SOQL, CustomObject metadata, CWD boundary, and CLI v2 cross-check Gates; upgraded P0 to PASS while keeping P1 unstarted and recording remaining Upstream/concurrency risks. |
| P1-BL-1.0 | 2026-08-22 | Recorded maintainer acceptance of P0, corrected the historical `SECOND_TEST_USER` input omission without rewriting P0 results, entered P1 on an isolated feature branch, retained a database-free in-memory repository, and reserved the non-implemented P4 `DIAGNOSTIC` connection role. |
| P1-BL-1.1 | 2026-08-22 | Closed P1 as PASS after real A/B JWT/identity and official Tool execution, bidirectional forgery denial, 20-request zero-leak concurrency, metadata/CWD/workspace isolation, request cleanup, stdio/HTTP/P0 regressions, zero official TypeScript patches, and SFoA changed-code lint; P2 remains unstarted pending maintainer review. |
| P1-BL-1.2 | 2026-08-22 | Recorded maintainer acceptance of P1 and authorization for P2 after rerunning the accepted P1 build, 22/22 tests, strict lint, and live two-user validation; P2 remains unstarted until its branch is created from updated `main`. |
| P2-BL-1.0 | 2026-08-22 | Fast-forwarded accepted P1 to `main`, created the dedicated P2 branch, and entered a read-only, stateless remote-runtime phase with internal Bearer authentication, default-deny Tool governance, bounded requests, no database/cache, and no official Salesforce TypeScript patch. |
| P2-BL-1.1 | 2026-08-22 | Closed P2 as PASS after authenticated stateless HTTP, default-deny/read-only Tool governance, remote schemas, bounds/timeouts/drain, real A/B and 50-request zero-leak validation, Inspector/official Tool/root regressions, measured fresh-JWT latency without cache, no CLI/database/DML dependency, and zero official Salesforce TypeScript changes; P3 remains unstarted pending maintainer review. |
| P2-BL-1.2 | 2026-08-22 | Closed P2 Closure HOTFIX01 with an actual public-Provider inventory Gate, one executable audited dx-core contract catalog, enabled-contract startup fail-closed behavior, Agent-field whitelist projection, ADR-0007, 18/18 P2 tests, full live/protocol/root regressions, zero official Salesforce TypeScript changes, and no P3 scope. |
| P3-BL-1.0 | 2026-08-22 | Recorded maintainer acceptance of P2 and HOTFIX01, reran zero-drift upstream validation and 18/18 P2 tests, fast-forwarded and pushed `main`, created the dedicated P3 branch, and entered minimal generic CREATE/UPDATE with strict Object-by-Operation default-deny governance and no DELETE. |
| P3-BL-1.1 | 2026-08-22 | Closed P3 as PASS after the official capability audit, thin two-Tool SDK Provider, strict default-deny Object-by-Operation policy, separate mutation Tool governance, stable safe error mapping, 12/12 Provider and 8/8 Host tests, real SFoA CREATE/UPDATE/validation/authorization/forgery/cleanup evidence, complete P0/P1/P2/root regressions, zero official TypeScript patches, and no DELETE/database/Redis/cache/pool; P4 remains unstarted pending maintainer review. |
| P3-BL-1.2 | 2026-08-23 | Closed P3-Closure HOTFIX01 with conservative ambiguous-outcome semantics, structured `MCP_DML_OUTCOME_UNKNOWN`, no-automatic-retry/read-before-retry Tool guidance, 16/16 Provider and 10/10 Host tests, full live/protocol/root regressions, zero official TypeScript changes, and no idempotency/retry/database/Redis/UPSERT/DELETE/P4 scope. |
| P3-BL-1.3 | 2026-08-23 | Closed P3-Closure HOTFIX02 with request-owned mutation-start awareness, outer-timeout UNKNOWN classification after SDK dispatch, 180000/120000 fail-closed timeout hierarchy, pinned JSforce POST/PATCH no-retry evidence, 17/17 Provider and 18/18 Host tests, complete live/protocol/root regressions, zero official/JSforce patches, and no persistence/retry/UPSERT/DELETE/P4 scope. |
| P4-BL-1.0 | 2026-08-23 | Recorded maintainer final acceptance of P3 and authorization of P4; reran the clean P3 17/17 Provider, 18/18 Host, zero-drift upstream, and five-workspace lint Gates; fast-forwarded/pushed `main` without squashing; created the dedicated P4 branch; and entered audit-first diagnosis/runtime context with no capability pre-claimed. |
| P4-BL-1.1 | 2026-08-23 | Implemented the audited three-Tool context Provider, fixed request-scoped DIAGNOSTIC boundary, official Tool adapters, REST UI API record-action facts, bounds/guidance/security tests, and complete P0–P3 regressions; USER A/B live Gates passed, but real diagnostic Tooling/metadata remained NOT TESTED without `SFOA_DIAGNOSTIC_USERNAME`, so P4 closed as PARTIAL and P5 remained unauthorized. |
| P4-BL-1.2 | 2026-08-23 | Recorded Maintainer acceptance of the P4 implementation and an explicit Phase-Gate waiver deferring the external-credential live diagnostic closure; revalidated 10/10 Context Provider, 7/7 P4 Host, 26/26 Identity Runtime, zero upstream drift, and six-workspace changed-code lint; authorized P5 development while requiring a renewed P4 closure attempt and evidence before P5 final PASS. |
| P5-BL-1.0 | 2026-08-23 | Fast-forwarded and pushed the accepted P4 history to `main` at `e6ae8d5`, created `feature/p5-admin-control-plane`, entered P5 with three SFoA-owned workspaces, MySQL-authoritative production mode plus default env compatibility, immutable per-request policy snapshots, durable safe audit, bounded bootstrap Admin authentication, no Salesforce permission replica/Redis/cache, and the deferred P4 live closure prerequisite. |
| P5-BL-1.1 | 2026-08-24 | Closed all locally executable P5 engineering and full-stack Gates: real MySQL application/test provisioning, migrations/checksums/schema/bootstrap, CWD-independent root resolution, dynamic MCP governance/audit/outage behavior, Admin security/transactions, React mocked and real full-stack E2E, startup/health, P0–P4 regressions, zero official TypeScript changes, and complete acceptance evidence. Retained `P5 = PARTIAL` because the independent P4 live Diagnostic chain is NOT TESTED; no merge or P6 authorization. |
| P5-BL-1.2 | 2026-08-24 | Closed the deferred external Gate with one real independent Diagnostic account: real Admin/P4 fresh JWT identity, Tooling API, official metadata, bounds, CWD restoration, exact cleanup, execution-boundary audit, formal `validate:p4` overall PASS, and a subsequent complete `validate:p5` PASS. Advanced current status to P4 FINAL ACCEPTED, P5 PASS/COMPLETE awaiting Maintainer review, and P6 entry ready without merging P5 or starting P6. |
| P5-BL-1.3 | 2026-08-24 | Corrected the Windows local `p5:dev` orchestration after reproducing overlapping Yarn/Corepack/Vite process-tree access failures: sequential project-local backend builds, port preflight, backend readiness before Vite, resolved proxy targeting, truthful nonzero failure, complete child-tree shutdown, and actionable login transport errors. P5 acceptance status and the P6 review boundary are unchanged. |
| P6E-BL-1.0 | 2026-08-24 | Recorded Maintainer final acceptance of the completed P5 closure and authorized only P6-Entry OPT01 for Chinese Admin UX, MCP connectivity guidance, deterministic Dify instructions, and the WorkBuddy Salesforce Skill. P6 Real-Agent Evaluation remains unstarted until the OPT01 Gate passes; P0–P5 evidence is unchanged. |
| P6E-BL-1.1 | 2026-08-24 | Completed P6-Entry OPT01 with Admin-visible zh-CN and Ant locale, safe same-host/LAN/TLS connector guidance, a deterministic current Tool/policy/Diagnostic-driven Dify instruction generator, baseline Agent prompts, and the progressive-disclosure WorkBuddy/CodeBuddy Salesforce Skill. Final package and aggregate P5 regressions passed with no MCP protocol rename, database migration, Salesforce/MCP Runtime behavior change, or secret exposure; P6 Real-Agent Evaluation is READY but not started. |
| P6A-BL-1.0 | 2026-08-26 | Completed P6-Agent-01 with one pure Playbook `1.0.0` source, deterministic multi-client renderers and drift Gate, request-scoped MCP Instructions/Resources/Prompt, governed Tool fallback and trusted record links, current Buntu/USER_BOUND/Internal setup, and focused identity/governance regressions. Dynamic Forms evidence remains NOT AVAILABLE; no Runtime Form Engine, object-specific rule, prompt table, permission replica, SDK upgrade, official Salesforce TypeScript change, or whole-P6 completion is claimed. |
| P6DML-BL-1.0 | 2026-08-27 | Extended the canonical Playbook to `1.1.0` and completed P6-DML-01 with one constrained managed-rule child model, trusted request-scoped platform Lookup and CREATE-only AI marker resolution, server-wins/action-context/Agent guidance, Admin CRUD UX, pre-dispatch no-late-mutation timeout semantics, and explicit `SFOA_LIGHTNING_BASE_URL`. Generic constants/defaults, business seeds, metadata sync, cache, Runtime Form Engine, Connection-origin fallback, and official Salesforce TypeScript changes remain absent; live Salesforce Gates remain Maintainer-run. |
| P7-E2E-AUDIT-BL-1.0 | 2026-08-29 | Established the authoritative P7-01 through P7-08 plan and entered P7-01 only: compatible Audit master evolution, ordered Event/API and bounded Payload Evidence models, centralized sanitization, historical API/UI compatibility, migration/isolation/fail-open Gates, and explicit deferral of request context, async pipeline, transport instrumentation, Workbench, and diagnostic Skill. |
| P7-E2E-AUDIT-BL-1.1 | 2026-08-30 | Recovered fully applied MySQL 005 schemas whose migration ledger write was interrupted, and restored the explicit default-off Buntu raw-token troubleshooting audit under a narrow durable-only boundary. Generic secret sanitization and Runtime fail-open behavior remain mandatory; P7-02 is still not started. |
| P7-E2E-AUDIT-BL-1.2 | 2026-08-30 | Implemented P7-02 server-authoritative Request Audit Context, controlled identity/route enrichment, thin AsyncLocalStorage carrier, one-context/one-Audit-Call linkage, bounded optional client metadata, and a 100-way Promise-interleaving zero-leak Gate; P7-03 remains unstarted. |
| P7-E2E-AUDIT-BL-1.3 | 2026-08-30 | Recorded Maintainer completion of P7-01/P7-02 and implemented P7-03 request-bound collection, explicit terminal authority, immutable bounded Snapshot, capacity-1000 non-blocking Queue, batch-50 background Writer, two-connection Audit pool, bounded retry/shutdown, health metrics, and 50/100/200 isolation/fail-open/performance Gates. P7-04 remains unstarted. |
| P7-SF-API-AUDIT-BL-1.0 | 2026-08-31 | Recorded Maintainer completion of P7-03 and implemented P7-04 per-wire-attempt JSforce auditing, deterministic API classification, Purpose scopes, bounded critical-failure preservation, migration 006, same-pipeline asynchronous persistence, retry/duplicate/failure/OAuth/50-100-200 MySQL and paired performance Gates. P7-05 remains unstarted. |
| P7-SOQL-DML-EVIDENCE-BL-1.0 | 2026-08-31 | Implemented P7-05 nested request-local semantic scopes, exact `publicApiCallId` enrichment, parsed Query statistics without response reparse, requested/managed/submitted DML evidence, migration 007, bounded/fail-open handling, parallel/interleaved/50-100-200/MySQL/performance Gates, and zero additional Salesforce API calls. P7-06 remains unstarted. |
| P7-MCP-PAYLOAD-BL-1.0 | 2026-09-01 | Recorded Maintainer completion of P7-04/P7-05 and implemented P7-06 single-read MCP request capture, bounded actual wire response observation, logical/transport separation, JSforce-owned request/final-response payload evidence, exact Event/API association, 256 KiB/64/1 MiB bounds with error reservation, migration 008, asynchronous Writer hashing/persistence, and error/timeout/disconnect/2MiB/50-100-200/MySQL/performance Gates. P7-07 remains unstarted. |
| P7-AUDIT-WORKBENCH-BL-1.0 | 2026-09-01 | Recorded Maintainer completion of P7-06 and implemented P7-07 as an Admin read path: shared Trace DTOs, full master filters, deterministic first failure, ordered Event/API timeline, metadata-only Payload listing and per-item lazy body retrieval, Chinese-first split Workbench, UNKNOWN/PARTIAL semantics, Buntu identity compatibility, and Windows Node test-runner stabilization. P7-08 remains unstarted. |
| P7-MAINTAINER-SKILL-BL-1.0 | 2026-09-01 | Implemented P7-08 as one advisory canonical Maintainer Skill with generated Codex/Claude/CodeBuddy copies, Windows Node sync/check/package, Project Snapshot/Doctor, predefined read-only MySQL inspection, and real-schema P7 Audit reconstruction. ADR-0017 removes the earlier public diagnostic MCP Tool assumption; no Runtime, Salesforce, schema, or business Tool surface is added. |
| P7-LAZY-CONNECTION-BL-1.0 | 2026-09-01 | Completed P7-09 with one request-owned Promise-memoized Salesforce resource, route-only OrgService, delayed live API-version workspace configuration, lazy DML/official/context/Diagnostic acquisition, zero local/protocol Salesforce calls, exact one-Connection remote call-count and concurrent/failure/cleanup regression Gates. No Tool contract, identity/governance/Audit semantic, dependency, migration, cache/pool, Agent guidance, Admin UI, or official Salesforce TypeScript change. |
| P7-LAZY-CONNECTION-HOTFIX01 | 2026-09-02 | Closure HOTFIX: explicit `requiresSalesforceConnection` boolean replaces the `hostOwnedArguments.includes('usernameOrAlias')` Connection heuristic (get_username=false, run_soql_query/retrieve_metadata=true), enforced by an upstream-drift guard; DML lazy-auth failure aligned to the DML output contract; Tool `durationMs` pinned as end-to-end latency including lazy auth/connection. Live P4 Diagnostic PASS; P2/P3 env validators NOT RE-RUN under the mysql+BUNTU checkout. |
| MANAGED-LOOKUP-FALLBACK-1.0 | 2026-09-05 | Add explicit-user-first platform Lookup strategy, compatible ENUM/CHECK migration 010, safe capabilities and Playbook 1.5.0; preserve strict strategies, request identity, Salesforce authority, and audit summaries. |
| MANAGED-LOOKUP-FALLBACK-HOTFIX01 | 2026-09-05 | Require CREATE-only fallback with migration 011 and Playbook 1.5.1; reject duplicate client aliases before lookup and align Action Context object casing. Preserve user deployment history and strict strategies. |
| DSH-SCENARIOS-BL-1.0 | 2026-11-13 | Add the DSH plugin standard-scenario control plane: `sfoa_identity_route.can_manage_dsh_scenarios` as the only grant, migration 018 with the `crm_dsh_standard_scenarios` catalogue and the `crm_dsh_scenario_files` LONGBLOB store, server-owned `version`/`revision` with patch auto-increment on every edit/attachment change, tombstone soft delete, four-carrier actor resolution (Buntu token, USER_BOUND credential, Admin session, client-token-gated platform header), the plugin REST surface `/api/dsh/**` with CORS and the Console alias `/admin/api/dsh/**` under the new `standard-scenarios` module, plus the Console page and the identity-route grant switch. No MCP Tool, Provider, Salesforce authorization, identity-routing, DML governance, or Audit fail-open semantic change. |
| DSH-SCENARIOS-BL-1.1 | 2026-11-17 | Promote the DSH scenario business system from a payload key to a first-class field: `dshBusinessSystemSchema` (trim, 1–32, no `\ / : * ? " < > |`) as the optional create/update field with top-level → `scenarioPayload.businessSystem` → `CRM` read priority, the same value written back to both places on every write (payload stays `passthrough`), migration 019 adding indexed `crm_dsh_standard_scenarios.business_system` with a payload-derived backfill that touches neither `revision`/`version`/`updated_at`, `GET /api/dsh/scenarios?businessSystem=X` exact case-insensitive filtering, and a Console form field, catalogue tag/filter, keyword search and equal-height card layout. No MCP Tool, Provider, Salesforce authorization, identity-routing, DML governance, or Audit fail-open semantic change. |
| SCOPED-CONSOLE-ACCOUNTS-BL-1.0 | 2026-10-15 | Add config-file restricted Console accounts under ADR-0034: a nine-id module contract over an explicit default-deny `(method, path)` endpoint table, one privilege tier plus a bootstrap-Admin `fullAccess` short-circuit, enumerated read-only cross-module closures, `modules` on `AdminSessionDto`, Console navigation/landing/in-place 403 derived from it, fail-closed startup validation, per-account login limiting with a source backstop, and `actor_admin` attribution with migration 015 and an `actorAdmin` audit filter. Console account-access layer only: no MCP Tool, Tool contract, provider, request lifecycle, governance, or Salesforce behavior change. |
| DSH-SCENARIO-SCOPE-BL-1.0 | 2026-12-03 | Add a business-unit visibility scope to DSH standard scenarios and a Salesforce-free roster under ADR-0037: `sfoa_business_unit` master data whose immutable `business_unit_api` (case-sensitive, `as_cs`) is the only matching key while `label` is presentation, `sfoa_platform_user` as the superset roster for every platform user with `sfoa_identity_route` demoted to an optional CRM binding, migration 020 with a `ROUTE_BACKFILL` profile per existing route, migration 021 adding `scope_mode` plus the two grant tables with every existing scenario set to `ALL`, `auth.authenticated = route.enabled OR profile.enabled` split from the unchanged `canManageStandardScenario = route.enabled AND can_manage_dsh_scenarios`, per-request union resolution over business units or an explicit person allow-list with no deny list, `RESTRICTED`-with-no-grants refused as `400 MCP_CONTROL_PLANE_CONFIGURATION_INVALID`, allow-list stripped for non-managers, revocation deliberately absent from `deletedScenarioIds`, and the `platform-users` / `business-units` Console modules plus the scenario scope editor and roster-backed route picker. Admin API DSH surface and control-plane schema only: no MCP account routing, Tool, Provider, identity-route matching, DML governance, or Audit fail-open semantic change. |
| DSH-SELF-REGISTER-BL-1.0 | 2026-12-07 | Add plugin-driven platform-user self-registration: `POST /api/dsh/platform-users/register` creates an `SELF_REGISTERED` profile for the caller the request already authenticated (Buntu token, USER_BOUND credential or client-token-gated platform header), with `business_unit_api = NULL` and `enabled = 1`, resolved from the credential rather than the body, create-only and idempotent with a profile-before-route decision order, `401 DSH_SCENARIO_TOKEN_INVALID` for Admin sessions or unverified identities, `409 DSH_PLATFORM_USER_DISABLED` / `409 DSH_PLATFORM_USER_ROUTE_DISABLED` for disabled states, an internal non-serialized `verifiedPlatformUserId` on the actor resolution, migration 022 widening the `source` CHECK to `SELF_REGISTERED` without a column or backfill change, the Console source label and an `unclassified` roster filter (`GET /admin/api/platform-users?unclassified=true`). No `auth` DTO change, no GET-path write, no automatic business-unit assignment, no route/profile re-enablement, and no MCP account routing, Tool, Provider, DML governance or Audit semantic change. |

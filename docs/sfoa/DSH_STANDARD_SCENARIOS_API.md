# DSH 插件标准场景协同与管控 API（DSH-01 / DSH-01.1 / DSH-02）

本文是 `crm-dsh-plug`（DSH 客户端插件）与 MCP 控制平面对接的**唯一接口契约**。所有标准场景的权限、可见范围、发布、编辑、软删除、版本升级与预设附件分发都通过这些接口完成。

- 服务进程：`@sfoa/admin-api`（Admin API，默认 `127.0.0.1:8081`）
- 插件前缀：`/api/dsh/**`
- 控制台前缀：`/admin/api/dsh/**`（React Admin 后台使用，见 §7）
- 数据表：`crm_dsh_standard_scenarios`（含 `business_system`、`scope_mode` 列）、`crm_dsh_scenario_files`、`crm_dsh_scenario_business_units`、`crm_dsh_scenario_users`、`sfoa_business_unit`、`sfoa_platform_user`；写权限列：`sfoa_identity_route.can_manage_dsh_scenarios`

---

## 1. 身份与权限模型

### 1.1 权限来源

标准场景的写权限**挂在用户身份路由上**，不是独立授权表：

```
Buntu Token / USER_BOUND Token / 平台身份头
        │
        ▼
platformUserId ──► sfoa_identity_route(platform_user_id) ──► can_manage_dsh_scenarios
                                                     └────► salesforce_username（响应的 crmUsername）
```

- `can_manage_dsh_scenarios = 1` 且路由 `enabled = 1` → 可创建 / 编辑 / 删除 / 管理附件。
- 否则（含未传 Token、Token 无效、路由停用）→ 只读：可以拉取 `PUBLISHED` 场景与下载附件，写接口返回 `403 DSH_SCENARIO_PERMISSION_DENIED`。
- React Admin 后台管理员通过登录态 Session 调用时，等同于授权用户（仍需具备 `标准场景管理` 模块权限）。

### 1.1.1 认证与授权是两件事（DSH-02）

自 DSH-02 起，**能调用接口**和**能管理标准场景**来自两个不同的来源：

| 判定 | 依据 | 结果 |
| --- | --- | --- |
| 认证（`auth.authenticated`） | 身份路由 `enabled = 1` **或** 平台用户档案 `enabled = 1` | 是 → 可以拉取自己有权限看到的场景 |
| 写授权（`auth.canManageStandardScenario`） | **仅** 身份路由 `enabled = 1` 且 `can_manage_dsh_scenarios = 1` | 是 → 可写 |

也就是说：**没有 Salesforce 账号的人也能是合法调用者**。这类用户只有 `sfoa_platform_user` 档案行，没有路由行、没有 CRM 账号、没有 USER_BOUND 凭证，`auth.crmUsername` 为 `null`，`canManageStandardScenario` 恒为 `false`。

这条分离是刻意的：
- 认证放宽到档案，是为了让非 Salesforce 用户能用只读的标准场景；它**不**改变任何 Tool 的可用性。MCP 的账号路由与工具治理仍只认路由行，工具调用路径完全没有走这里。
- 写授权仍只认路由行，所以「谁能在插件里改标准场景」的答案与 DSH-01 完全一致，没有因为引入事业体而扩大。

### 1.2 Token 传递方式（按优先级）

| 优先级 | 载体 | 示例 |
| --- | --- | --- |
| 1 | `Authorization: Bearer <token>` | `Authorization: Bearer buntu-xxxx` |
| 1 | `X-Buntu-Token: <token>` | `X-Buntu-Token: buntu-xxxx` |
| 1 | Query 参数 `buntuToken` | `GET /api/dsh/scenarios/permission?buntuToken=buntu-xxxx` |
| 1 | Body 字段 `buntuToken`（JSON 请求体） | `{"buntuToken":"buntu-xxxx","scenarioId":"..."}` |
| 2 | Admin 登录态 Cookie（仅后台） | 浏览器同源自动携带 |
| 3 | 平台身份头（仅 `MCP_AUTH_MODE=internal_bearer` 且同时出示 `MCP_CLIENT_TOKEN`） | `Authorization: Bearer <MCP_CLIENT_TOKEN>` + `X-SFOA-Platform-User: <platformUserId>` |

> 优先级 3 的安全前提：**必须**同时出示部署共享的 `MCP_CLIENT_TOKEN`。单独发 `X-SFOA-Platform-User` 不会被视为身份（否则任何人都能冒充）。

Token 类型判定：以 `sfoa_ub1_` 开头视为 MCP 用户凭证（按 SHA-256 摘要匹配 `sfoa_identity_credential`），其余交由 Buntu 校验接口 `MCP_BUNTU_VALIDATE_TOKEN_URL` 解析。Token 本身从不写入日志或审计。

### 1.3 `auth` 对象

所有响应都带同一个 `auth` 结构，插件据它决定 UI：

```json
{
  "authenticated": true,
  "platformUserId": "10086",
  "crmUsername": "user@example.com",
  "canManageStandardScenario": true,
  "businessUnitApi": "SALES_EAST",
  "businessUnitLabel": "华东销售事业体"
}
```

| 字段 | 含义 |
| --- | --- |
| `authenticated` | Token/身份是否解析成功，且路由或档案处于启用状态（DSH-02 起包含只有档案的非 CRM 用户） |
| `platformUserId` | 解析出的平台用户编号；未认证为 `null` |
| `crmUsername` | 该路由绑定的 CRM 账号；未认证或无路由为 `null` |
| `canManageStandardScenario` | 是否可在插件中管理标准场景（决定是否展示「设为标准场景」勾选框）；**只由路由行决定** |
| `businessUnitApi` | 该用户所属事业体 API；未认证或未归类为 `null`（DSH-02） |
| `businessUnitLabel` | 上述事业体的展示标签，仅供 UI 显示；未认证或未归类为 `null`（DSH-02） |

> `businessUnitApi` / `businessUnitLabel` 是**新增字段**，老插件忽略即可。插件不需要自己判断可见性 —— 列表接口已经过滤过；这两个字段只用于「为什么我看不到某场景」这类提示文案。

---

### 1.4 可见性范围（DSH-02）
### 1.4.1 模型

每个标准场景带一个可见范围，二选一：

| `scopeMode` | 含义 | 命中条件 |
| --- | --- | --- |
| `ALL`（默认） | 全员可见 | 认证通过即可见。**这是 DSH-02 之前所有场景的语义**，迁移时置为 `ALL`，行为与升级前完全一致 |
| `RESTRICTED` | 指定范围 | 调用者所在 `businessUnitApi` ∈ 授权事业体集合 **或** `platformUserId` ∈ 授权用户白名单 |

RESTRICTED 是**并集，没有黑名单**：命中任一条件即可见。

```
可见 = scopeMode = 'ALL'
     或 调用者.businessUnitApi ∈ businessUnitApis
     或 调用者.platformUserId ∈ allowedPlatformUserIds
```

判定细节：

- **大小写敏感**。事业体 API 与平台用户编号都用 MySQL `utf8mb4_0900_as_cs` 排序规则比较，`SALES_EAST` 与 `sales_east` 是两个不同的值。写接口在入库前做 trim 与去重，不做大小写折叠。
- **调用的时刻取值，不缓存**。每次列表/下载请求都按调用者当前的档案与路由重新判定，所以改档案、改授权立刻生效。
- **未归类 = 只看得见 `ALL`**。`businessUnitApi` 为 `null` 的档案不命中任何事业体授权。
- **停用的档案 = 什么都看不到**。档案 `enabled = 0` 时不认证，列表返回空。
- **停用的事业体不再匹配新授权**，但已存在的授权行保留（便于审计追溯与恢复）。删除事业体则被 `409` 拒绝，除非先解除全部引用。

### 1.4.2 谁能设置范围

只有 `canManageStandardScenario = true` 的调用者能写 `scope`。**非管理者拿到的场景对象里 `allowedPlatformUserIds` 恒为空数组** —— 白名单是「谁被单独点名」的组织信息，不该下发给普通用户；`businessUnitApis` 保留，因为它是「这个场景发给哪个事业体」的业务说明，插件需要它来展示。

### 1.4.3 与插件同步算法的关系

`GET /api/dsh/scenarios` 返回的 `scenarios` 与 `deletedScenarioIds` **已经按可见性过滤**。对插件来说，「不在列表里」和「被软删除」是两种不同的信号：

- 出现在 `deletedScenarioIds` → 服务端明确要求卸载。
- 既不在 `scenarios` 也不在 `deletedScenarioIds` → 你可能**只是不再命中可见范围**（或场景被下架 `ARCHIVED`）。插件应把它移出可选列表，但**不要**把它当作被删除而清除用户数据。

> **已知边界（重要）**：收回可见性时服务端**不**下发任何「清理指令」，也**不会**把该场景写进 `deletedScenarioIds`。这保证了一条错误配置不会造成用户侧的数据丢失，代价是「被收回」与「被删除」在协议层不可区分。插件端若要区分，只能依赖本地保存的 `revision`：场景重新可见后服务端返回的仍是同一行，`revision` 连续；真正的删除有墓碑。**当前约定：插件按 §3 的算法把它当「不可用」处理，不删除本地副本。**

---

## 2. 接口总览

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/dsh/scenarios` | 无需 | 全量同步：**当前调用者可见的**场景 + 已删除场景 ID（见 §1.4） |
| GET | `/api/dsh/scenarios/permission` | 无需 | 权限快速预检 |
| GET | `/api/dsh/business-units` | 需认证 | 事业体词表，供插件的「发给哪个事业体」选择器使用（DSH-02） |
| GET | `/api/dsh/platform-users?q=` | 可管理 | 平台用户编号检索，供「指定用户」白名单选择器使用（DSH-02.1）；非管理者 403 |
| POST | `/api/dsh/platform-users/register` | 需 Token / 身份头 | 首次访问自助建档（DSH-02.2）；**不接受 Admin 会话**，无平台身份返回 401 |
| POST | `/api/dsh/scenarios` | 可管理 | 新建标准场景（同 ID 则走编辑升版） |
| PUT | `/api/dsh/scenarios/{scenarioId}` | 可管理 | 编辑标准场景（强制升版） |
| DELETE | `/api/dsh/scenarios/{scenarioId}` | 可管理 | 软删除（返回墓碑） |
| POST | `/api/dsh/scenarios/{scenarioId}/attachments` | 可管理 | 上传预设附件（升版） |
| DELETE | `/api/dsh/scenarios/{scenarioId}/attachments/{attachmentId}` | 可管理 | 删除预设附件（升版） |
| GET | `/api/dsh/scenarios/{scenarioId}/attachments/{attachmentId}` | 无需（PUBLISHED） | 下载附件二进制 |

**CORS**：允许的方法为 `GET, POST, PUT, DELETE, OPTIONS`；允许的请求头为 `Authorization, Content-Type, X-Buntu-Token, X-SFoA-CSRF-Token, Accept`；响应暴露 `Content-Disposition, X-SFoA-Content-Sha256, X-Correlation-Id`。允许的来源由 `SFOA_DSH_ALLOWED_ORIGINS` 控制（默认 `*`）。预检请求返回 `204`。

---

## 3. 全量/增量同步

### `GET /api/dsh/scenarios`

Query：

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `includeDeleted` | `true` | 是否返回已软删除的场景 ID 数组 |
| `includeArchived` | `false` | 是否包含 `ARCHIVED`；**仅授权用户生效**，普通用户即使传 `true` 也只得到 `PUBLISHED` |
| `businessSystem` | 不筛选 | 按业务系统精确过滤（大小写不敏感），空值等同于不传；值不合法返回 `400 DSH_SCENARIO_INPUT_INVALID` |

响应 `200`：

```json
{
  "auth": {
    "authenticated": true,
    "platformUserId": "10086",
    "crmUsername": "user@example.com",
    "canManageStandardScenario": false,
    "businessUnitApi": "SALES_EAST",
    "businessUnitLabel": "华东销售事业体"
  },
  "scenarios": [
    {
      "scenarioId": "account-review",
      "title": "客户年度回顾",
      "category": "客户经营",
      "businessSystem": "CRM",
      "description": "按客户汇总年度机会与交付情况。",
      "version": "1.0.3",
      "revision": 4,
      "scopeMode": "RESTRICTED",
      "businessUnitApis": ["SALES_EAST", "SALES_WEST"],
      "allowedPlatformUserIds": [],
      "scenarioPayload": {
        "pinnedSkills": ["crm-account-brief"],
        "welcomeMessage": "我来帮你完成客户年度回顾。",
        "inputDraft": "请回顾 {{accountName}} 的年度情况",
        "prePinnedContext": { "objectApiName": "Account" },
        "sourceType": "COMPANY_STANDARD",
        "readonlyForNormalUser": true,
        "businessSystem": "CRM"
      },
      "presetAttachments": [
        {
          "attachmentId": "att_3f2c…",
          "fileName": "季度回顾模板.txt",
          "mimeType": "text/plain",
          "fileSize": 2048,
          "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
          "downloadUrl": "/api/dsh/scenarios/account-review/attachments/att_3f2c…"
        }
      ],
      "status": "PUBLISHED",
      "createdByPlatformUid": "10086",
      "createdByCrmUser": "user@example.com",
      "updatedByPlatformUid": "10086",
      "createdAt": "2026-09-01T08:00:00.000Z",
      "updatedAt": "2026-09-02T10:12:00.000Z"
    }
  ],
  "deletedScenarioIds": ["legacy-scenario"]
}
```

`downloadUrl` 是**相对路径**，插件用自身的 API base 拼接（`new URL(downloadUrl, apiBase)`）。

**响应已按可见性过滤**：`scenarios` 只包含调用者有权看到的场景（§1.4），`deletedScenarioIds` 只包含同样可见范围内的墓碑。非管理者看到的 `allowedPlatformUserIds` 恒为 `[]`。

### 事业体词表 `GET /api/dsh/business-units`（DSH-02）

插件「设为标准场景 → 发给哪个事业体」的选择器不硬编码自己的列表，读这里：

```json
{
  "auth": { "...": "同上" },
  "businessUnits": [
    { "api": "SALES_EAST", "label": "华东销售事业体" },
    { "api": "SALES_WEST", "label": "华西销售事业体" }
  ]
}
```

- 只返回 `enabled = 1` 的事业体，按 API 排序；停用的不出现（不能作为新授权）。
- **未认证返回 `200` + 空数组**，而不是 `403`：这是个下拉选择器，为它整体报错会让一个本来正常的界面报错。`auth` 块说明为什么是空的。
- 该接口只读，不提供任何写能力；维护事业体在后台「事业体管理」页（§7）。

### 平台用户检索 `GET /api/dsh/platform-users?q=`（DSH-02.1）

插件「指定范围 → 指定用户」的选择器不内置通讯录，按编号或姓名从这里查：

```json
{
  "auth": { "...": "同上" },
  "platformUsers": [
    { "platformUserId": "10086", "userName": "张三", "businessUnitApi": "SALES_EAST", "businessUnitLabel": "华东销售事业体" }
  ]
}
```

- **仅管理者可用**（`auth.canManageStandardScenario === true`）；非管理者与未认证调用均返回 `403 DSH_SCENARIO_PERMISSION_DENIED`。普通用户不该能枚举名册，DSH-02 也已明确不把他们被单独点名的信息下发。
- `q` 先 trim，最长 128 字符，超长 `400 DSH_SCENARIO_INPUT_INVALID`；**空 `q` 返回空数组**而不是整份名册——这是有界检索，不是导出接口。
- 最多返回 50 条，按平台用户编号排序；只返回 `enabled = 1` 的档案，停用的不会被选中（它无法认证，也就永远看不到场景）。
- 这里查不到的人**仍然可以填进白名单**（§5.7 不校验存在性，支持"先授权、后建档"）。插件必须允许手工输入编号，不能把这个下拉当作硬校验。
- 只读；档案维护在后台「用户与事业体」页（§7）。

### 自助建档 `POST /api/dsh/platform-users/register`（DSH-02.2）

插件在「标准场景」页签首次拿到 `auth.authenticated: false` 且用户明确带着有效凭据时调用。它只做一件事：**在名册里为调用者本人补一条档案**，页面因此不再是「当前账号还没有在 MCP 平台建档」的空态。

适用身份：`Authorization: Bearer <buntu-token>`、`X-Buntu-Token`、`?buntuToken=`、body 里的 `buntuToken`，或 `Authorization: Bearer <MCP_CLIENT_TOKEN>` + `X-SFOA-Platform-User: <id>`（仅 `internal_bearer`）。**Admin 会话不是平台用户**，用 Cookie 调用一律 `401`；本接口也不要求 CSRF（不读 Cookie，沿用插件侧的 CORS）。

请求（body 可省略，也可为 `{}`）：

```json
{ "userName": "张三" }
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `userName` | 否 | 显示名，字符串，≤ 128 字符。去控制字符、折叠空白、trim 后为空则回退为平台用户编号 |
| `platformUserId` | — | **不接受**。编号只能来自已校验的 token / 身份头；body 里出现该字段会被忽略（不是报错） |

响应 `201`（新建）或 `200`（已存在）：

```json
{
  "created": true,
  "authenticated": true,
  "platformUser": {
    "platformUserId": "61979",
    "userName": "张三",
    "businessUnitApi": null,
    "enabled": true,
    "source": "SELF_REGISTERED"
  }
}
```

- 只返回以上 5 个字段，不暴露 `id`、`remark`、`rowVersion`。
- `businessUnitApi` 恒为 `null`（未归类）：RunAI 事业体与 MCP 事业体口径不同，无法自动匹配，需要运营在后台分配。
- 幂等：`created:false` + 已有记录，可安全重试；并发重复调用只会产生一条档案（唯一键兜底，冲突后重读返回现有状态）。

判定矩阵（按此顺序，前一条命中即返回）：

| # | 名册 `sfoa_platform_user` | 身份路由 `sfoa_identity_route` | 结果 |
| --- | --- | --- | --- |
| 1 | 存在且 `enabled = 0` | 任意 | `409 DSH_PLATFORM_USER_DISABLED`，**不改动、不重新启用** |
| 2 | 存在且 `enabled = 1` | 任意 | `200`，`created:false`，返回现有记录（**不覆盖**姓名与事业体） |
| 3 | 无 | 存在且 `enabled = 0` | `409 DSH_PLATFORM_USER_ROUTE_DISABLED`，**不建档** |
| 4 | 无 | 存在且 `enabled = 1` | `200`，`created:false`，`platformUser:null`（已是合法用户，无需建档） |
| 5 | 无 | 无 | `201`，写入 `source = SELF_REGISTERED`、`businessUnitApi = NULL`、`enabled = 1` |

> 第 1 条优先于第 3 条：「这个人被停用」是关于人的决定，比「他的 CRM 绑定被停用」更强；两者都停用时返回 `DSH_PLATFORM_USER_DISABLED`。

错误：

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `DSH_SCENARIO_INPUT_INVALID` | `userName` 非字符串或超过 128 字符 |
| 400/415 | `DSH_SCENARIO_REQUEST_INVALID` / `DSH_SCENARIO_UNSUPPORTED_MEDIA_TYPE` | 有 body 但不是合法 JSON / 不是 `application/json` |
| 401 | `DSH_SCENARIO_TOKEN_INVALID` | 没有可验证的平台身份（无 token、token 无效、凭据停用、Admin 会话） |
| 409 | `DSH_PLATFORM_USER_DISABLED` | 名册中存在但已停用 |
| 409 | `DSH_PLATFORM_USER_ROUTE_DISABLED` | 存在停用的身份路由且名册无档案 |

### 业务系统（`businessSystem`，DSH-01.1）

`businessSystem` 自 1.7.0 起就是插件的必填字段（决定进入场景时落在哪个工作区，并用作目录名）。

- **服务端永远返回顶层字段。** 它是可查询的一等字段：数据库有独立列、可按它过滤，后台有该列与筛选。
- **写回时顶层与 `scenarioPayload.businessSystem` 是同一个值。** 1.8.0 插件通过 payload 的 passthrough 同步该字段，`pick()` 先读 payload，因此 payload 里始终保留一份副本；服务端写路径保证两者不会分叉。
- **读取优先级**：请求顶层 `businessSystem` → `scenarioPayload.businessSystem` → 默认 `CRM`。
- **不要求客户端改调用方式。** 已有 1.8.0 插件继续只发 payload 也能正常工作；顶层字段是**新增的可选入参**，不是新必填项。老数据由迁移 019 回填（从 payload 取值，取不到用 `CRM`），回填**不会**改动 `version` / `revision`。

### 插件同步算法（建议实现）

1. 启动 / 定时同步：`GET /api/dsh/scenarios?includeDeleted=true`；只关心某一个工作区时加 `&businessSystem=CRM`。
2. 对每个远端 `scenarioId`：
   - 本地未安装 → 安装（把 `scenarioPayload` 落库为只读标准场景，记录 `version`/`revision`）。
   - 本地已安装且 `revision` 或 `version` 与本地不同 → **直接覆盖升级**（标准场景本身不可编辑，不需要合并）。
3. 对 `deletedScenarioIds` 中的每个 ID：若本地已安装 → 卸载并清理。
4. 本地安装过但远端 `scenarios` 与 `deletedScenarioIds` 都没有（例如被改成 `ARCHIVED`）→ 视同不可用，移出标准场景列表（保留本地数据或提示用户，由插件决定）。
5. 打开「新建/编辑场景」抽屉前调用 `GET /api/dsh/scenarios/permission`，`canManageStandardScenario === true` 才展示「设为标准场景」勾选框。

---

## 4. 权限预检

### `GET /api/dsh/scenarios/permission`

无需 Token 也能调用（此时返回 `authenticated: false`）。

```bash
curl -s http://127.0.0.1:8081/api/dsh/scenarios/permission \
  -H 'Authorization: Bearer <buntu-token>'
```

```json
{
  "authenticated": true,
  "platformUserId": "10086",
  "crmUsername": "user@example.com",
  "canManageStandardScenario": true
}
```

---

## 5. 写接口

### 5.1 新建 / 发布 `POST /api/dsh/scenarios`

必填：`scenarioId`、`title`、`description`、`scenarioPayload`。可选：`category`（默认 `通用场景`）、`businessSystem`（缺省按 §3 的优先级解析，最终为 `CRM`）、`scope`（缺省 `ALL`，见 §5.7）、`status`（默认 `PUBLISHED`）。

```json
{
  "scenarioId": "account-review",
  "title": "客户年度回顾",
  "category": "客户经营",
  "businessSystem": "CRM",
  "description": "按客户汇总年度机会与交付情况。",
  "scope": { "scopeMode": "RESTRICTED", "businessUnitApis": ["SALES_EAST"] },
  "scenarioPayload": { "pinnedSkills": ["crm-account-brief"], "welcomeMessage": "…" }
}
```

规则：

- 服务端**强制**写入 `scenarioPayload.sourceType = "COMPANY_STANDARD"`、`scenarioPayload.readonlyForNormalUser = true`，并写入 `scenarioPayload.businessSystem`（与顶层一致）。
- 首次创建：`version = "1.0.0"`、`revision = 1`、`status = "PUBLISHED"`；`businessSystem` 缺省为 `CRM`。
- `scenarioId` 已存在（含已软删除的行）→ 自动走 §5.2 的编辑升版逻辑（重新上架时版本继续递增，不会回到 1.0.0）。此时 `businessSystem` 也按 §5.2 的三条规则处理：**本次请求没有指明就保持原值**，不会被重置为 `CRM`——1.7.0 插件重新发布场景时并不知道该字段，静默把场景搬离原工作区比留下旧表单值更糟。
- 请求体中若出现 `version` / `revision`，整单以 `400 DSH_SCENARIO_INPUT_INVALID` 拒绝（未知字段），因为这两个字段永远由服务端持有。
- `scope` 缺省为 `ALL`（全员可见），与 DSH-02 之前的行为一致；1.7/1.8 插件不传该字段也不会改变任何可见性。

响应 `201`：`{ "auth": {...}, "scenario": { ...完整场景对象 } }`

### 5.2 编辑 `PUT /api/dsh/scenarios/{scenarioId}`

部分更新：只传需要改的字段，未传字段保持原值。

```json
{ "title": "客户年度回顾（标准版）", "description": "……", "businessSystem": "TAPD", "status": "ARCHIVED" }
```

`businessSystem` 的三条编辑规则：

| 请求体 | 结果 |
| --- | --- |
| 传了顶层 `businessSystem` | 以它为准（不合法 → `400 DSH_SCENARIO_INPUT_INVALID`） |
| 只传 `scenarioPayload` 且其中有可用的 `businessSystem` | 采纳 payload 中的值 |
| 都没给 | **保持原值**（不会重置为 `CRM`），payload 副本同步保持不变 |

升版规则（**服务端强制**，客户端传入的旧值一律忽略）：

| 字段 | 变化 |
| --- | --- |
| `version` | 补丁位 +1：`1.0.2` → `1.0.3` |
| `revision` | +1：`3` → `4` |
| `updatedByPlatformUid` | 当前操作者 |
| `updatedAt` | 当前时间 |

> 只改 `businessSystem` 也是一次普通编辑：`version` / `revision` 照常各进一位。反之，**迁移回填**不属于编辑，不会改动这两个值。

响应 `200`：`{ "auth": {...}, "scenario": {...} }`

### 5.3 软删除 `DELETE /api/dsh/scenarios/{scenarioId}`

- `status` → `DELETED`，`revision` +1（`version` 保持不变：墓碑不是新版本）。
- 关联附件二进制立即从 `crm_dsh_scenario_files` 删除。

响应 `200`：

```json
{
  "auth": { ... },
  "deleted": true,
  "scenarioId": "account-review",
  "revision": 6,
  "deletedScenarioIds": ["account-review", "legacy-scenario"]
}
```

### 5.4 上传预设附件 `POST /api/dsh/scenarios/{scenarioId}/attachments`

两种请求体，二选一：

**A. JSON Base64（推荐，任何运行时都可用）**

```json
{
  "fileName": "季度回顾模板.txt",
  "mimeType": "text/plain",
  "contentBase64": "5a2j5bqm5Zue6aG+5qih5p2/…",
  "sha256": "可选的客户端摘要，若与服务端计算结果不一致则拒绝"
}
```

**B. multipart/form-data**

```bash
curl -X POST http://127.0.0.1:8081/api/dsh/scenarios/account-review/attachments \
  -H 'Authorization: Bearer <buntu-token>' \
  -F 'file=@./季度回顾模板.txt;type=text/plain'
```

规则：

- `sha256` 由服务端对**实际收到的字节**计算并入库；客户端摘要仅用于校验。
- 每次上传都会把主场景 `version` 补丁位 +1、`revision` +1。
- 单个场景最多 20 个附件；单文件上限 `SFOA_DSH_MAX_ATTACHMENT_BYTES`（默认 10 MiB）。

响应 `201`：`{ "auth": {...}, "scenario": {...}, "attachment": { "attachmentId": "att_…", "downloadUrl": "/api/dsh/…", … } }`

### 5.5 删除预设附件 `DELETE /api/dsh/scenarios/{scenarioId}/attachments/{attachmentId}`

删除附件行、重建主表 `presetAttachments`，并把主场景 `version` +1 个补丁位、`revision` +1。响应 `200`：`{ "auth": {...}, "scenario": {...} }`。

### 5.6 下载附件 `GET /api/dsh/scenarios/{scenarioId}/attachments/{attachmentId}`

- 返回原始字节，`Content-Type` 为入库的 MIME，`Content-Disposition: attachment; filename="…"; filename*=UTF-8''…`。
- 附带 `X-SFoA-Content-Sha256`，插件可直接比对 `presetAttachments[].sha256`。
- `DELETED` 场景的附件返回 `404`；`ARCHIVED` 场景的附件仅授权用户可下载。
- **可见性同样适用于下载**：不可见的场景，其附件下载一律 `404`（不区分「不存在」与「看不到」，避免用下载接口做存在性探测）。

### 5.7 可见范围写入（`scope`，DSH-02）

`scope` 是 `POST` 与 `PUT` 的可选字段：

```json
{ "scope": { "scopeMode": "RESTRICTED", "businessUnitApis": ["SALES_EAST"], "allowedPlatformUserIds": ["P1001"] } }
```

| 请求 | 结果 |
| --- | --- |
| 整块 `scope` 省略 | **保持原值**（新建时即 `ALL`） |
| `scopeMode = "ALL"` | 放宽为全员可见，并**清空**两个授权列表 |
| `scopeMode = "RESTRICTED"` 且给了 `businessUnitApis` | 用新列表替换事业体授权；`allowedPlatformUserIds` 不传则保持原值 |
| `scopeMode = "RESTRICTED"` 且给了 `allowedPlatformUserIds` | 用新列表替换白名单；`businessUnitApis` 不传则保持原值 |
| `scopeMode = "RESTRICTED"` 且两个列表最终都为空 | `400 MCP_CONTROL_PLANE_CONFIGURATION_INVALID`（这会把场景对所有人隐藏，等同于故障） |

规则：

- 列表在入库前做 trim、去重、排序；空字符串项被丢弃。
- `businessUnitApis` 的每一项都必须在 `sfoa_business_unit` 中存在，否则 `400 MCP_CONTROL_PLANE_CONFIGURATION_INVALID` 并列出未知的 API。
- `allowedPlatformUserIds` **不校验存在性**：允许给「还没建档的人」预留授权，等档案建好即生效。这也避免了建档与授权之间的先后顺序耦合。
- 上限：`businessUnitApis` ≤ 50 项，`allowedPlatformUserIds` ≤ 500 项，超限 `409`。
- 改 `scope` 与其他字段一样会升版（`version` 补丁位 +1、`revision` +1），因为可见范围是场景内容的一部分。
- 只有 `canManageStandardScenario = true` 能写；非管理者带 `scope` 的请求按 §5 的规则统一 `403 DSH_SCENARIO_PERMISSION_DENIED`。

---

## 6. 错误契约

统一错误体（HTTP 状态码 + 稳定错误码）：

```json
{
  "error": { "code": "DSH_SCENARIO_PERMISSION_DENIED", "message": "…", "issues": [{ "path": "scenarioId", "message": "…" }] },
  "correlationId": "a1b2c3d4-…"
}
```

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `DSH_SCENARIO_INPUT_INVALID` | 字段缺失/格式不符（`issues` 给出逐字段原因） |
| 400 | `MCP_CONTROL_PLANE_CONFIGURATION_INVALID` | 可见范围不合法：`RESTRICTED` 却没有任何授权、引用了不存在的事业体、授权数量超限（DSH-02） |
| 400 | `DSH_SCENARIO_REQUEST_INVALID` | 非 JSON 体、multipart 缺文件、路径编码非法 |
| 403 | `DSH_SCENARIO_PERMISSION_DENIED` | 无 `can_manage_dsh_scenarios` 权限 |
| 403 | `DSH_SCENARIO_ORIGIN_NOT_ALLOWED` | `Origin` 不在允许列表 |
| 403 | `DSH_SCENARIO_CSRF_INVALID` | 后台 Session 调用且缺少 CSRF（仅后台） |
| 404 | `DSH_SCENARIO_NOT_FOUND` | 场景或附件不存在 / 已软删除 / 未上架 |
| 405 | `DSH_SCENARIO_METHOD_NOT_ALLOWED` | 方法不匹配 |
| 401 | `DSH_SCENARIO_TOKEN_INVALID` | 自助建档缺少可验证的平台身份（含 Admin 会话、无效 token、已停用凭据）（DSH-02.2） |
| 409 | `MCP_CONTROL_PLANE_CONFLICT` | 并发写入冲突 |
| 409 | `DSH_PLATFORM_USER_DISABLED` | 自助建档：该平台用户在名册中已存在但 `enabled = 0`（DSH-02.2） |
| 409 | `DSH_PLATFORM_USER_ROUTE_DISABLED` | 自助建档：该平台用户存在停用的身份路由且名册无档案（DSH-02.2） |
| 413 | `DSH_SCENARIO_REQUEST_TOO_LARGE` | 附件或请求体超限 |
| 415 | `DSH_SCENARIO_UNSUPPORTED_MEDIA_TYPE` | 非 `application/json` 或 `multipart/form-data` |
| 500 | `MCP_ADMIN_AUDIT_FAILED` | 审计落库失败，变更已回滚（不会出现「改了但没记录」） |
| 503 | `MCP_CONTROL_PLANE_UNAVAILABLE` | MySQL / 控制平面不可用 |

校验约束（服务端 `zod` 严格模式）：

- `scenarioId`：`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`，且不能是保留字 `permission`。
- `title` ≤ 128、`category` ≤ 64、`description` ≤ 4000 字符。
- `businessSystem`：trim 后 1–32 字符，且不能包含 `\ / : * ? " < > |`（与插件端的目录名校验完全一致）。顶层字段与 `?businessSystem=` 过滤参数使用同一规则。
- `scenarioPayload`：JSON 对象，序列化后 ≤ 256 KiB；`pinnedSkills` 为 ≤50 个字符串；未知键（包括 `businessSystem`）原样保留。
- `fileName` 禁止路径分隔符与控制字符；`mimeType` 必须是合法 `type/subtype`。
- `scope`（DSH-02）：`scopeMode ∈ {ALL, RESTRICTED}`；`businessUnitApis` 每项 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`，≤ 50 项；`allowedPlatformUserIds` 每项 ≤ 128 字符，≤ 500 项；未知键整单拒绝（`dshScenarioScopeSchema` 是 `strict` 的）。

---

## 7. 后台（React Admin）使用说明

DSH-02 之后，与标准场景相关的后台页面有四个，各自职责单一：

| 菜单 | 模块 id | 职责 |
| --- | --- | --- |
| **用户身份路由** | `identity-routes` | 只回答「这个人的 Salesforce 账号是哪个、有没有 MCP 凭证、能不能管标准场景」。没有 CRM 账号的人**不**在这里 |
| **用户与事业体** | `platform-users` | 全员名册：谁是这个平台的人、属于哪个事业体、是否启用。**含非 Salesforce 用户** |
| **事业体管理** | `business-units` | 事业体主数据：API（不可改）+ 标签 + 启用状态 |
| **标准场景管理** | `standard-scenarios` | 场景目录与可见范围 |

- 后台通过 `/admin/api/dsh/**` 调用同一套逻辑：先由 ADR-0034 模块表鉴权，再复用 Admin CSRF 规则，因此 scoped 账号没有该模块时请求直接 `403 MCP_ADMIN_FORBIDDEN`。
- 「标准场景管理」模块额外持有两段**只读**端点（`GET /admin/api/business-units`、`GET /admin/api/platform-users`），因为范围编辑器要读这两个词表；**写**它们仍分别需要各自模块的授权（`module-paths.ts` 里方法敏感）。
- 用户身份路由页有「插件标准场景权限」列与开关，可随时开启/回收某个平台用户的标准场景管理权限；新建路由时可从「用户与事业体」搜索选人，避免手抄两个必须精确匹配的标识。
- 场景卡片展示 **业务系统** 与 **可见范围**（`全员可见` 或 事业体标签 + 「指定用户 N 人」）；卡片上方提供**关键字搜索**与**业务系统筛选**。
- 新建/编辑弹窗的「可见范围」是单选：`全员可见` / `指定范围`。选「指定范围」时必须至少给一个事业体或一个平台用户，否则前端拦下、服务端再用 `400 MCP_CONTROL_PLANE_CONFIGURATION_INVALID` 兜底。
- 「用户与事业体」页支持**批量粘贴导入**（`平台用户编号,用户名称,事业体 API`），逐行报告失败原因；已存在的编号跳过而不覆盖。
- 「用户与事业体」页的「事业体」筛选提供**「未归类（待分配）」**选项（请求参数 `?unclassified=true`）。这是自助登记用户的待办队列：选中后即列出还没分配事业体的人，直接编辑分配即可。
- 卡片为等高网格（`grid-auto-rows: 1fr`）：标题最多 2 行、介绍最多 3 行，Skill 与附件超出上限时折叠为 `+N` 气泡，操作区固定在卡片底部。

---

## 8. 部署与运维

1. 执行迁移：`yarn db:migrate`。相关迁移按顺序为 `018_dsh_standard_scenarios`（建表）、`019_dsh_scenario_business_system`（加列并回填）、`020_business_units_platform_users`（事业体与平台用户档案 + 存量路由回填）、`021_dsh_scenario_scope`（`scope_mode` 列 + 两张授权表）、`022_platform_user_self_registered`（`source` 约束放宽到 `SELF_REGISTERED`，不改列宽、不回填）。
2. 迁移 020 的存量回填：把 `sfoa_identity_route` 里已有的 `platform_user_id` 全部插入 `sfoa_platform_user`（`source = 'ROUTE_BACKFILL'`、`business_unit_api = NULL`）。**必须先跑这一步**：`sfoa_platform_user` 是全员超集，漏了存量用户会让「用户与事业体」页看起来少了人。
3. 迁移 021 给所有存量场景置 `scope_mode = 'ALL'`，即升级前后可见性完全一致，无需人工逐条确认。
4. 反向代理（与 `/admin/api/` 同一后端）：

   ```nginx
   location /api/dsh/ {
       proxy_pass http://127.0.0.1:8081/api/dsh/;
       proxy_set_header Host $host;
       client_max_body_size 16m;   # ≥ SFOA_DSH_MAX_ATTACHMENT_BYTES × 4/3
   }
   ```

5. 环境变量：`SFOA_DSH_ALLOWED_ORIGINS`、`SFOA_DSH_MAX_ATTACHMENT_BYTES`（见 `.env.example`）。
6. MySQL `max_allowed_packet` 必须大于附件上限（默认 10 MiB 时保持 ≥ 16 MiB）。
7. 审计：每次写操作在**同一事务**内写入一条 `channel=ADMIN` 审计行，`operation` 为 `CREATE_DSH_SCENARIO` / `UPDATE_DSH_SCENARIO` / `DELETE_DSH_SCENARIO` / `ADD_DSH_SCENARIO_ATTACHMENT` / `DELETE_DSH_SCENARIO_ATTACHMENT`，`recordId` 为 `scenarioId`，`requestSummary` 含 `businessSystem` 与可见范围概要（`scopeMode`、授权事业体、白名单**人数** —— 不写具体人名，避免把组织关系散落到审计表）。插件端操作记为 `actorAdmin = dsh:<platformUserId>`。事业体与平台用户档案的增删改同样各写一条审计行（`operation` 为 `CREATE_/UPDATE_/DELETE_BUSINESS_UNIT` 与 `CREATE_/UPDATE_/DELETE_PLATFORM_USER`，后者的审计行带 `platformUserId`）。
8. 迁移 019 的回填语义：老行取 `scenario_payload.businessSystem`（1–32 字符且不含 `\ / : * ? " < > |` 才采纳，否则回落 `CRM`），随后把该值写回 payload 使顶层与 payload 一致。回填**不改** `revision`、`version`、`updated_at`，已安装的插件不会因此重新下载场景。

---

## 9. 已知边界与后续（DSH-02）

| 边界 | 现状 | 影响 / 后续 |
| --- | --- | --- |
| 收回可见性不下发清理指令 | 被收回的场景不在列表里，也不在 `deletedScenarioIds` 里（§1.4.3） | 插件把它当「不可用」而非「已删除」，本地副本保留。这是刻意的：宁可留一份看不见的副本，也不要因为一次误配置丢用户数据 |
| 白名单不校验平台用户是否存在 | `allowedPlatformUserIds` 允许写未知编号 | 支持「先授权、后建档」。副作用是拼错编号不会立刻报错，后台表单靠「从档案选人」降低误输 |
| 可见范围只在场景粒度 | 没有「事业体默认可见某类场景」这类规则 | 场景数增长后，逐个维护成本上升；若出现稳定模式，再引入模板或按 `businessSystem` 的批量授权 |
| 插件端尚未实现范围 UI | 本次只交付 MCP 后端与后台（DSH 插件侧单独迭代） | 插件新建标准场景时可用 `/api/dsh/business-units` 带出事业体选项、用 `scope` 提交；不实现也不影响既有行为（默认 `ALL`） |
| 事业体删除是硬阻塞 | 仍被用户或场景引用时 `409 MCP_CONTROL_PLANE_CONFLICT` | 运维路径是「先停用，迁移完引用再删」；停用不影响历史记录可读 |
| 自助登记只建「未归类」档案 | `POST /api/dsh/platform-users/register` 只写 `businessUnitApi = NULL` 的 `SELF_REGISTERED` 行，不猜事业体、不做 RunAI→MCP 映射 | 该用户**只能看到 `ALL` 场景**，直到运营在「用户与事业体」页分配事业体。分配入口：该页「事业体」筛选的「未归类（待分配）」（`GET /admin/api/platform-users?unclassified=true`）。若自助登记用户本身有**停用的**身份路由或**停用的**档案，接口返回 409 而不是绕过停用 |
| 自助登记不重新启用任何东西 | 已存在的档案 / 路由一律不 update，只读后返回或拒绝 | 一次误停用不会被用户自己的首次访问「复活」；恢复必须由运营在后台操作 |

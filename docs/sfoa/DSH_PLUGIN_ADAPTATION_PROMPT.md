# DSH 插件适配 MCP 管理后台 DSH-02 变更 — 开发 Prompt

> 直接把本文整体发给 DSH 开发者 / 创造模式 Agent。本文自包含：你不需要本次对话的上下文。

---

## 1. 你的角色与任务

你是 `crm-dsh-plug`（DSH 场景插件）的开发者。MCP 管理后台已完成一轮名为 **DSH-02** 的升级：**标准场景可以按事业体 / 指定用户控制可见范围**，并且平台新增了不依赖 Salesforce 账号的用户名册。

你的任务：**只修改 DSH 插件仓库**，让插件正确适配这轮变更。MCP 仓库（`/d/GitProject/sfoa-enterprise-mcp`）是契约来源，**不要修改它**。

- 插件仓库：`D:\GitProject\crm-dsh-plug`，当前 `main` @ `4996cf8`，版本 `1.16.1`
- 唯一契约文档：`D:\GitProject\sfoa-enterprise-mcp\docs\sfoa\DSH_STANDARD_SCENARIOS_API.md`（必须通读 §1.1.1、§1.4、§2、§3、§5.7、§6、§9）
- MCP 侧源码仅供核对：`packages/sfoa-admin-api/src/dsh/dsh-scenario-router.ts`、`packages/sfoa-control-plane/src/dsh-scenario-service.ts`
- 服务前缀：`/api/dsh/**`（插件），由 `@sfoa/admin-api` 提供，默认 `127.0.0.1:8081`；测试环境经 nginx `http://crmmcptest.runner-corp.com.cn:9000/api/dsh/` 代理

工作方式：先读代码再动手；按 P0 → P1 → P2 顺序实现；每完成一段跑 `npm test`（`node --test`）；最后按第 7 节做验收并报告结果。

---

## 2. MCP 侧这次到底改了什么（对你可见的部分）

### 2.1 `auth` 对象新增两个字段

所有响应都带：`businessUnitApi`（调用者所属事业体编码）、`businessUnitLabel`（展示名）。未认证或未归类为 `null`。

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

**认证与写授权现在是两件事**：`authenticated = 路由启用 OR 平台档案启用`；`canManageStandardScenario` 仍只看路由行的 `can_manage_dsh_scenarios`。所以 `crmUsername = null` 的用户是合法的只读用户，可以安装标准场景。

### 2.2 场景对象新增三个字段

`scopeMode`（`ALL` / `RESTRICTED`）、`businessUnitApis`（事业体编码数组）、`allowedPlatformUserIds`（平台用户编号数组）。

- `ALL` = 全员可见，是迁移给所有存量场景的默认值，行为与升级前一致。
- `RESTRICTED` = 事业体命中 **或** 白名单命中（并集，无黑名单）。
- **非管理者拿到的 `allowedPlatformUserIds` 恒为 `[]`**；这不是"没有白名单"，是服务端刻意不下发。`businessUnitApis` 对所有人保留。

### 2.3 新增两个只读词表端点

```
GET /api/dsh/business-units          -> { auth, businessUnits: [{api,label}] }
GET /api/dsh/platform-users?q=张三   -> { auth, platformUsers: [{platformUserId,userName,businessUnitApi,businessUnitLabel}] }
```

- `business-units`：任何已认证调用者可读；未认证返回 200 + 空数组，不报错。
- `platform-users`：**仅管理者可读**，否则 403 `DSH_SCENARIO_PERMISSION_DENIED`。`q` trim 后 ≤128 字符，空 `q` 返回 `[]`，最多 50 条，只返回启用档案。
- 白名单**允许写未建档的编号**（先授权后建档）。所以人员选择器必须同时支持手工输入，不能把下拉当硬校验。

### 2.4 写接口新增可选顶层 `scope`

```json
{
  "scope": {
    "scopeMode": "RESTRICTED",
    "businessUnitApis": ["SALES_EAST"],
    "allowedPlatformUserIds": ["P1001"]
  }
}
```

- 整块省略 = 保持原值（新建即 `ALL`），所以 1.16.1 插件不传也不会变。
- `scopeMode: "ALL"` = 放宽并**清空**两个列表。
- `RESTRICTED` 只传一个列表 = 替换该列表，另一个保持。
- 两个列表最终都为空 → `400 MCP_CONTROL_PLANE_CONFIGURATION_INVALID`。
- 事业体编码必须已存在（否则同码 400）；平台用户编号不校验存在性。上限 50 / 500，超限同码 400。
- **大小写敏感**：`SALES_EAST` 与 `sales_east` 是两个不同的值，不要折叠。
- 改 `scope` 与普通编辑一样升版：`version` 补丁位 +1、`revision` +1。

### 2.5 列表与附件的可见性过滤（最容易出事）

- `GET /api/dsh/scenarios` 返回的 `scenarios` 和 `deletedScenarioIds` **都已按调用者可见性过滤**。
- 场景不再可见时：它不在 `scenarios` 里，**也不在 `deletedScenarioIds` 里**。
- 不可见场景的附件下载返回 `404`（不区分"不存在"与"看不到"）。

---

## 3. 已确定的决策（不要重新讨论、不要另起方案）

1. **收回可见性 = 本地副本保留但隐藏。** 不要卸载、不要清理资产。只有出现在 `deletedScenarioIds` 里才是真删除。理由：一次误配置不该毁掉用户本地数据；"被收回"与"被删除"在协议层不可区分，这是 MCP 侧明确的已知边界。
2. **非 Salesforce 用户在插件里仍用 Buntu token 识别平台用户编号。** 不新增身份载体，不要求 `crmUsername` 非空。
3. **平台用户检索走 MCP 新接口 `GET /api/dsh/platform-users?q=`。** 插件不内置通讯录。
4. **"插件标准场景权限"开关仍然只在 MCP 后台「用户身份路由」页配置。** 本次不迁移到「用户与事业体」，插件侧也不要尝试写它。
5. MCP 账号路由、Tool 契约、Provider、DML 治理、Audit 语义全部不变；插件侧不要为了这次适配去改 MCP 调用链或 Token 传递方式。

---

## 4. 必须实现的内容

### P0-1 同步算法改三态（最高优先级）

文件：`lib/core/api.js` → `performSync()`（约 945–974 行）。

当前代码在 `remote === undefined` 时会 `pruneCardAssets(local)`、把场景从 `store.scenarios` 移除、并从激活里 `dropScenarioEverywhere`。这在 DSH-02 下会把"只是不再可见"的场景当成删除，清掉用户数据。改为：

| 远端结果 | 含义 | 插件行为 |
|---|---|---|
| 在 `scenarios` 里 | 可见 | 现有逻辑：按 `version`/`revision` 升级或保持不变 |
| 在 `deletedScenarioIds` 里 | 真删除（墓碑） | 现有逻辑：卸载 + 清理资产 + 清激活 |
| 两边都没有 | 不可见（被收回可见性 / `ARCHIVED`） | **从「公司推出的场景」目录隐藏，但保留 `store.scenarios` 里的已安装副本与资产，不要清激活** |

补充要求：
- `deletedScenarioIds` 现在也按可见性过滤，不能拿"墓碑变少了"当删除信号。
- 场景重新可见后服务端返回同一行、`revision` 连续，插件应能自动恢复显示，不要产生重复卡。
- 同步结果里建议增加 `unavailable`（不可见）计数，便于日志与诊断。

### P0-2 `auth` 保留新字段

文件：`lib/core/registry.js` → `normalizeAuth()`（约 132 行）。

当前是白名单式重建，只保留 4 个字段，会丢 `businessUnitApi` / `businessUnitLabel`。补上，用于 UI 解释"为什么我看不到某场景"。

注意：`GET /api/dsh/scenarios/permission` 实际返回完整 `auth`（文档 §4 示例只列了 4 个字段，以代码为准），所以权限预检也能拿到事业体信息。

### P0-3 写请求携带 `scope`

文件：`lib/core/registry.js` → `toRemoteWritePayload()`（约 294 行），以及 `lib/core/api.js` 的 `normalizeScenario` / `createStandardScenario` / `updateStandardScenario`。

- `scope` 必须放在**顶层**，不能像 `businessSystem` 那样塞进 `scenarioPayload`——服务端顶层是 zod `.strict()`，多一个字段就 400。
- 让 draft 可携带 `scope`，create/update 时透传；**用户没选范围时不发送 `scope`**（保持原值/默认 ALL）。
- 服务端返回的场景对象里读回 `scopeMode` / `businessUnitApis`，写回时保持不丢。

### P1-1 事业体 + 平台用户选择器

文件：`lib/client.js`，「设为插件标准场景」配置区（约 2725–2753 行）及编辑器草稿结构（约 2188、2200 行）。

- 「可见范围」单选：`全员可见` / `指定范围`。
- 选「指定范围」时：事业体多选（从 `business-units` 读，显示 label、提交 api）+ 平台用户编号输入（从 `platform-users?q=` 检索，显示 `userName`，提交 `platformUserId`）。
- 校验：至少一项；事业体 ≤50、白名单 ≤500；编号 trim、去重、**大小写原样提交**；允许输入检索不到的编号并给出"该编号尚未建档，仍可授权"的提示。
- 词表为空时显示引导文案（去 MCP 后台建事业体），不要空下拉。
- 编辑已有标准场景时，先读回已有 `scope` 回填选择器；非管理者看到的白名单为空是正常现象，不要把它解释成"没有白名单"从而在保存时清空。

### P1-2 卡片展示范围

文件：`lib/core/registry.js` → `fromRemoteScenario()`（约 198 行）+ 卡片渲染。

- 把 `scopeMode` / `businessUnitApis` 带进本地卡结构并设置默认值；老存档缺字段按 `ALL` 处理，不能因缺字段整卡校验失败。
- 公司场景卡显示「全员可见」或事业体标签；白名单人数只对管理者可见（普通用户拿不到，不要显示 0 人误导）。

### P1-3 错误提示

文件：现有 toast / 错误处理处。

- `400 MCP_CONTROL_PLANE_CONFIGURATION_INVALID`：按 `issues` 给出可操作文案——"指定的事业体编码不存在，请核对大小写或先在 MCP 后台创建"、"指定范围至少要有一个事业体或一个用户"、"数量超出上限"。
- `409 MCP_CONTROL_PLANE_CONFLICT`：提示版本冲突，请重新同步后再改。
- `403 DSH_SCENARIO_PERMISSION_DENIED`：沿用现有"没有管理权限"文案。
- 附件下载 404：按"当前账号无权访问该场景或场景已删除"处理，不要覆盖本地已有副本。

### P2 测试与文档

- `test/api.test.js`：同步三态（可见 / 墓碑 / 不可见保留）、scope 透传与省略语义。
- `test/client.test.js`：范围选择器、空词表引导、非管理者白名单为空。
- `test/identity.test.js`：Buntu token 解析出的 `crmUsername = null` 用户可只读安装。
- 更新 `README.md` / `CHANGELOG.md`，版本号按仓库惯例递增。

---

## 5. 字段级 payload 示例

**新建带范围的标准场景**

```json
{
  "scenarioId": "account-review",
  "title": "客户年度回顾",
  "category": "客户经营",
  "businessSystem": "CRM",
  "description": "按客户汇总年度机会与交付情况。",
  "scope": {
    "scopeMode": "RESTRICTED",
    "businessUnitApis": ["SALES_EAST"],
    "allowedPlatformUserIds": ["P1001", "P_NOT_YET_REGISTERED"]
  },
  "scenarioPayload": {
    "pinnedSkills": ["crm-account-brief"],
    "inputDraft": "请回顾 {{accountName}} 的年度情况",
    "prePinnedContext": { "objectApiName": "Account" }
  }
}
```

**只改范围（PUT，其余字段不动）**

```json
{ "scope": { "scopeMode": "RESTRICTED", "businessUnitApis": ["SALES_WEST"] } }
```

**放宽为全员（清空两个列表）**

```json
{ "scope": { "scopeMode": "ALL" } }
```

---

## 6. 红线（不要做）

1. 不要在 `remote === undefined` 时卸载或清理资产。
2. 不要把 `scope` 塞进 `scenarioPayload`。
3. 不要把 `allowedPlatformUserIds` 当作硬校验——未建档编号合法。
4. 不要折叠事业体 / 用户编号的大小写。
5. 不要要求 `crmUsername` 非空才允许安装标准场景。
6. 不要修改 MCP 仓库、不要新增身份载体、不要改 Token 传递方式。
7. 不要在本轮尝试把"插件标准场景权限"开关迁移到「用户与事业体」页。

---

## 7. 验收场景与 curl

设 `BASE=http://127.0.0.1:8081/api/dsh`，`AUTH="Authorization: Bearer <buntu-token>"`。

```bash
# A. 列表已按可见性过滤（响应 scenarios + deletedScenarioIds + 新 auth 字段）
curl -s $BASE/scenarios -H "$AUTH"

# B. 权限预检：管理者/非管理者/无 CRM 用户分别确认 canManageStandardScenario 与 auth 新字段
curl -s $BASE/scenarios/permission -H "$AUTH"

# C. 事业体词表（未认证应 200 + 空数组）
curl -s $BASE/business-units -H "$AUTH"

# D. 平台用户检索（管理者 200；非管理者 403）
curl -s "$BASE/platform-users?q=张三" -H "$AUTH"

# E. 建带范围场景：未知事业体应 400，空授权应 400，正常应 201
curl -s -X POST $BASE/scenarios -H "$AUTH" -H 'Content-Type: application/json' -d '<第5节示例>'

# F. 改范围：只传 businessUnitApis 时白名单应保持；传 ALL 时两个列表清空
curl -s -X PUT $BASE/scenarios/account-review -H "$AUTH" -H 'Content-Type: application/json' -d '{"scope":{"scopeMode":"ALL"}}'

# G. 越权附件下载应为 404 且不带正文
curl -s -o /dev/null -w '%{http_code}\n' $BASE/scenarios/account-review/attachments/<att> -H "$AUTH"

# H. 真删除：响应 deletedScenarioIds 含该 id，插件同步后应卸载并清理
curl -s -X DELETE $BASE/scenarios/account-review -H "$AUTH"
```

必须额外做的人工回归（curl 测不出来）：

1. 在 MCP 后台把某场景从某事业体**收回可见性** → 插件同步后该场景从「公司推出的场景」目录消失，但已安装卡与资产**仍在**，激活不清。
2. 再授权回来 → 按 `revision` 自动恢复显示，不出现重复卡。
3. 用只有 Buntu token、`crmUsername = null` 的账号登录插件 → 能看到 `ALL` 场景并安装；看不到 `RESTRICTED`；管理开关不出现。
4. 事业体改名（label 变化）→ 插件展示新标签，但授权仍按 API 编码匹配，不失效。

---

## 8. 联调环境提醒

`GET /api/dsh/platform-users` 属于 MCP 分支提交 `50f96e1`。**当前 203 测试环境运行的是 `157e424`，尚未包含这个新端点**。联调前需先由 MCP 侧把 `50f96e1` 部署到 203；在那之前可先完成本地开发与单元测试，词表接口先按本文契约写 Fake。

---

## 9. 完成定义

- [ ] `npm test` 全绿，新增测试覆盖同步三态与 scope 透传。
- [ ] P0 / P1 全部实现，P2 测试与文档更新完成。
- [ ] 第 7 节 8 条 curl 与 4 条人工回归逐条有结果记录。
- [ ] 明确报告：哪些改动落在哪些文件、哪些验收项 PASS / BLOCKED、是否发现 MCP 契约与本文不一致（发现则先报告，不要自行改 MCP）。

import {
  DeleteOutlined,
  EditOutlined,
  ImportOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Modal,
  Pagination,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useState } from 'react';
import type { PlatformUserRecord, PlatformUserSource } from '@sfoa/control-plane';
import { adminApi, type PlatformUserImportResult } from '../api/client.js';
import { EmptyState, ErrorState, LoadingState, MutationError } from '../components/QueryState.js';
import { PageFrame } from '../components/PageFrame.js';
import { StatusTag } from '../components/StatusTag.js';
import { formatDateTime } from '../localization.js';

/**
 * DSH-02 platform users.
 *
 * This register answers "who is this person, which business unit, may they use the platform at
 * all" for *everyone*, including people with no Salesforce account. It is deliberately not part of
 * the identity-route page: a non-CRM user has a profile and no route, credential or CRM account, and
 * filing them under "身份路由" would imply a binding that must not exist. A person with a CRM account
 * appears in both registers; the route stays the place that owns the Salesforce binding.
 *
 * `平台用户编号` is the same external identifier the identity route uses, so a person is one row in
 * each register rather than two rows in one, and it is immutable after creation because every stored
 * grant compares against it.
 */

type PlatformUserForm = Readonly<{
  platformUserId: string;
  userName: string;
  businessUnitApi: string | null;
  enabled: boolean;
  remark: string | null;
}>;

const PAGE_SIZE_OPTIONS = [25, 50, 100];

const SOURCE_LABELS: Readonly<Record<PlatformUserSource, string>> = Object.freeze({
  MANUAL: '手工建档',
  // Created by the route page when an operator binds a CRM account for someone not yet registered.
  ROUTE_AUTO: '路由自动建档',
  // Inserted by migration 020 from the routes that already existed before this register did.
  ROUTE_BACKFILL: '路由存量回填',
  // Created by the DSH plugin itself on a first visit with a valid credential and no profile.
  SELF_REGISTERED: '自助登记',
});

/**
 * The business-unit filter's "not classified yet" option.
 *
 * It cannot be an empty value: an empty filter is indistinguishable from "no filter" and would
 * silently show the whole roster. It also cannot be a plausible business-unit code — those must
 * start with a letter or digit — so the underscore-prefixed sentinel can never collide with a real
 * unit. This is the queue an operator works through after self-registration.
 */
const UNCLASSIFIED_FILTER = '__unclassified__';

export default function PlatformUsersPage() {
  const queryClient = useQueryClient();
  const { message, modal } = App.useApp();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [searchInput, setSearchInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [businessUnitFilter, setBusinessUnitFilter] = useState<string | undefined>();
  const [includeDisabled, setIncludeDisabled] = useState(false);
  const [editing, setEditing] = useState<PlatformUserRecord | 'create' | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [csv, setCsv] = useState('');
  const [importResult, setImportResult] = useState<PlatformUserImportResult | null>(null);
  const [form] = Form.useForm<PlatformUserForm>();

  const offset = (page - 1) * pageSize;
  const unclassifiedOnly = businessUnitFilter === UNCLASSIFIED_FILTER;
  const query = useQuery({
    queryKey: ['platform-users', pageSize, offset, keyword, businessUnitFilter, includeDisabled],
    queryFn: () => adminApi.platformUsers({
      limit: pageSize,
      offset,
      includeDisabled,
      ...(keyword ? { keyword } : {}),
      ...(unclassifiedOnly
        ? { unclassified: true }
        : businessUnitFilter ? { businessUnitApi: businessUnitFilter } : {}),
    }),
  });
  // The picker only offers enabled units: a disabled one must not receive new classifications.
  const units = useQuery({ queryKey: ['business-units', 'enabled'], queryFn: () => adminApi.businessUnits(false) });
  const unitOptions = (units.data?.items ?? []).map((unit) => ({
    value: unit.businessUnitApi,
    label: `${unit.label}（${unit.businessUnitApi}）`,
  }));

  const invalidate = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['platform-users'] });
    // The scope editor's user picker reads this same registry.
    await queryClient.invalidateQueries({ queryKey: ['dsh-scenarios'] });
  };

  const save = useMutation({
    mutationFn: (values: PlatformUserForm) => {
      const body = {
        userName: values.userName.trim(),
        businessUnitApi: values.businessUnitApi ?? null,
        enabled: values.enabled,
        remark: values.remark?.trim() ? values.remark.trim() : null,
      };
      if (editing === 'create') {
        return adminApi.createPlatformUser({ ...body, platformUserId: values.platformUserId.trim() });
      }
      if (!editing) return Promise.reject(new Error('未选择平台用户。'));
      return adminApi.updatePlatformUser(editing.platformUserId, { ...body, rowVersion: editing.rowVersion });
    },
    onSuccess: async () => {
      await invalidate();
      setEditing(null);
      form.resetFields();
      void message.success('平台用户档案已保存。');
    },
  });

  const toggleEnabled = useMutation({
    mutationFn: (record: PlatformUserRecord) => adminApi.updatePlatformUser(record.platformUserId, {
      userName: record.userName,
      businessUnitApi: record.businessUnitApi,
      enabled: !record.enabled,
      remark: record.remark,
      rowVersion: record.rowVersion,
    }),
    onSuccess: async (updated) => {
      await invalidate();
      void message.success(updated.enabled
        ? `已启用 ${updated.platformUserId}。`
        : `已停用 ${updated.platformUserId}，该用户将无法看到任何标准场景。`);
    },
  });

  const remove = useMutation({
    mutationFn: (record: PlatformUserRecord) => adminApi.deletePlatformUser(record.platformUserId, record.rowVersion),
    onSuccess: async () => {
      const remaining = Math.max(0, (query.data?.total ?? 1) - 1);
      const lastPage = Math.max(1, Math.ceil(remaining / pageSize));
      if (page > lastPage) setPage(lastPage);
      await invalidate();
      void message.success('平台用户档案已删除。');
    },
  });

  const importUsers = useMutation({
    mutationFn: (text: string) => adminApi.importPlatformUsers(text),
    onSuccess: async (result) => {
      setImportResult(result);
      await invalidate();
      setPage(1);
      void message.success(`导入完成：新增 ${result.created} 条，更新 ${result.updated} 条，跳过 ${result.skipped} 条。`);
    },
  });

  const mutationError = save.error ?? toggleEnabled.error ?? remove.error;

  const openCreate = (): void => {
    form.setFieldsValue({ platformUserId: '', userName: '', businessUnitApi: null, enabled: true, remark: null });
    setEditing('create');
  };

  const openEdit = (record: PlatformUserRecord): void => {
    form.setFieldsValue({
      platformUserId: record.platformUserId,
      userName: record.userName,
      businessUnitApi: record.businessUnitApi,
      enabled: record.enabled,
      remark: record.remark,
    });
    setEditing(record);
  };

  const applySearch = (): void => {
    setKeyword(searchInput.trim());
    setPage(1);
  };

  const resetFilters = (): void => {
    setSearchInput('');
    setKeyword('');
    setBusinessUnitFilter(undefined);
    setIncludeDisabled(false);
    setPage(1);
  };

  const confirmDelete = (record: PlatformUserRecord): void => {
    modal.confirm({
      title: '删除平台用户档案？',
      content: (
        <Space orientation="vertical" size="small" className="full-width">
          <Typography.Text>
            将被删除：<strong>{record.userName}</strong>（<code>{record.platformUserId}</code>）
          </Typography.Text>
          <ul className="guidance-list">
            <li>档案删除后，该用户不再匹配任何事业体范围，标准场景列表中只剩「全员可见」的场景。</li>
            <li>若该用户在标准场景白名单中被单独指定，该授权也随之失效。</li>
            <li>用户身份路由（若存在）不会被删除，需要在「用户身份路由」页面单独处理。</li>
          </ul>
        </Space>
      ),
      okText: '确认删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => remove.mutateAsync(record),
    });
  };

  const records = query.data?.items ?? [];
  const filtering = keyword !== '' || businessUnitFilter !== undefined || includeDisabled;

  return (
    <PageFrame
      title="用户与事业体"
      description="维护全部平台用户档案：无需 Salesforce 账号也可建档；每个用户归属一个事业体，标准场景的可见范围按事业体匹配。"
      action={
        <Space wrap>
          <Button type="primary" aria-label="新建平台用户" icon={<PlusOutlined />} onClick={openCreate}>新建平台用户</Button>
          <Button
            aria-label="批量导入平台用户"
            icon={<ImportOutlined />}
            onClick={() => { setCsv(''); setImportResult(null); setImportOpen(true); }}
          >批量导入</Button>
          <Button aria-label="刷新平台用户列表" icon={<ReloadOutlined />} loading={query.isFetching} onClick={() => void query.refetch()}>刷新</Button>
        </Space>
      }
    >
      <Space orientation="vertical" size="middle" className="full-width">
        <MutationError error={mutationError} />
        <Alert
          type="info"
          showIcon
          title="本页是全员名册，与「用户身份路由」不是二选一"
          description="需要调用 CRM 工具的用户，在本页建档后仍需在「用户身份路由」绑定 Salesforce 账号与 MCP 凭证；无需 CRM 的用户只在本页建档即可。两边以「平台用户编号」对齐，编号建档后不可修改。"
        />

        <div className="surface-card route-search-card" role="search" aria-label="搜索平台用户">
          <Input
            value={searchInput}
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索用户名称 / 平台用户编号 / 备注"
            aria-label="搜索用户名称 / 平台用户编号 / 备注"
            onChange={(event) => setSearchInput(event.target.value)}
            onPressEnter={applySearch}
          />
          <Select<string | undefined>
            allowClear
            value={businessUnitFilter}
            placeholder="全部事业体"
            aria-label="按事业体筛选"
            style={{ minWidth: 220 }}
            options={[{ value: UNCLASSIFIED_FILTER, label: '未归类（待分配）' }, ...unitOptions]}
            onChange={(value) => { setBusinessUnitFilter(value); setPage(1); }}
          />
          <Space size={6}>
            <Switch
              size="small"
              checked={includeDisabled}
              aria-label="包含已停用用户"
              onChange={(checked) => { setIncludeDisabled(checked); setPage(1); }}
            />
            <Typography.Text type="secondary">包含已停用</Typography.Text>
          </Space>
          <Button type="primary" icon={<SearchOutlined />} onClick={applySearch}>搜索</Button>
          <Button onClick={resetFilters}>重置</Button>
        </div>

        {query.isPending ? <LoadingState /> : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <div className="surface-card">
            {records.length === 0 ? (
              <EmptyState
                description={filtering ? '没有找到匹配的平台用户。' : '尚未建立任何平台用户档案。'}
                action={filtering ? <Button onClick={resetFilters}>清除筛选条件</Button> : <Button onClick={openCreate}>新建第一条档案</Button>}
              />
            ) : (
              <Table<PlatformUserRecord>
                rowKey="id"
                pagination={false}
                dataSource={[...records]}
                scroll={{ x: 1220 }}
                columns={[
                  {
                    title: '用户名称', dataIndex: 'userName', width: 160,
                    render: (value: string) => <Typography.Text strong>{value}</Typography.Text>,
                  },
                  {
                    title: '平台用户编号', dataIndex: 'platformUserId', width: 200,
                    render: (value: string) => <Typography.Text code copyable>{value}</Typography.Text>,
                  },
                  {
                    title: '事业体', dataIndex: 'businessUnitApi', width: 220,
                    render: (value: string | null) => value
                      ? (
                        <Tooltip title={`事业体 API：${value}`}>
                          <Tag color="blue">{unitLabel(units.data?.items ?? [], value)}</Tag>
                        </Tooltip>
                      )
                      : <Tooltip title="尚未归类：该用户只看得到「全员可见」的标准场景。"><Tag>未归类</Tag></Tooltip>,
                  },
                  {
                    title: '状态', dataIndex: 'enabled', width: 130,
                    render: (value: boolean, record) => (
                      <Space size={6}>
                        <Tooltip title={value ? '点击停用：该用户将看不到任何标准场景' : '点击启用'}>
                          <Switch
                            size="small"
                            checked={value}
                            aria-label={`启用状态 ${record.platformUserId}`}
                            loading={toggleEnabled.isPending && toggleEnabled.variables?.platformUserId === record.platformUserId}
                            onChange={() => toggleEnabled.mutate(record)}
                          />
                        </Tooltip>
                        <StatusTag label={value ? 'ENABLED' : 'DISABLED'} />
                      </Space>
                    ),
                  },
                  {
                    title: '来源', dataIndex: 'source', width: 130,
                    render: (value: PlatformUserSource) => <Tag>{SOURCE_LABELS[value] ?? value}</Tag>,
                  },
                  {
                    title: '备注', dataIndex: 'remark', width: 200, ellipsis: true,
                    render: (value: string | null) => value || <Typography.Text type="secondary">—</Typography.Text>,
                  },
                  { title: '最后更新', dataIndex: 'updatedAt', width: 180, render: formatDateTime },
                  {
                    title: '操作', fixed: 'right', width: 180,
                    render: (_value, record) => (
                      <Space size="small">
                        <Button
                          icon={<EditOutlined />}
                          aria-label={`编辑 ${record.platformUserId}`}
                          onClick={() => openEdit(record)}
                        >编辑</Button>
                        <Button
                          danger
                          icon={<DeleteOutlined />}
                          aria-label={`删除 ${record.platformUserId}`}
                          onClick={() => confirmDelete(record)}
                        >删除</Button>
                      </Space>
                    ),
                  },
                ]}
              />
            )}
            <Pagination
              className="table-pagination"
              current={page}
              pageSize={pageSize}
              total={query.data?.total ?? 0}
              showSizeChanger
              pageSizeOptions={PAGE_SIZE_OPTIONS.map(String)}
              showTotal={(total, range) => `第 ${range[0]}–${range[1]} 条，共 ${total} 条`}
              hideOnSinglePage={false}
              onChange={(nextPage, nextPageSize) => {
                if (nextPageSize !== pageSize) {
                  setPageSize(nextPageSize);
                  setPage(1);
                } else {
                  setPage(nextPage);
                }
              }}
            />
          </div>
        )}
      </Space>

      <Modal
        open={editing !== null}
        title={editing === 'create' ? '新建平台用户' : '编辑平台用户'}
        okText="保存档案"
        confirmLoading={save.isPending}
        onCancel={() => { setEditing(null); save.reset(); }}
        onOk={() => void form.submit()}
        destroyOnHidden
      >
        <Form<PlatformUserForm> form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <Form.Item
            name="platformUserId"
            label="平台用户编号"
            extra="唯一标识，建档后不可修改；与「用户身份路由」使用同一个编号。"
            rules={[
              { required: true, whitespace: true, message: '请输入平台用户编号。' },
              { max: 128 },
            ]}
          >
            <Input autoComplete="off" disabled={editing !== 'create'} />
          </Form.Item>
          <Form.Item
            name="userName"
            label="用户名称"
            rules={[{ required: true, whitespace: true, message: '请输入用户名称。' }, { max: 128 }]}
          >
            <Input autoComplete="off" showCount maxLength={128} />
          </Form.Item>
          <Form.Item
            name="businessUnitApi"
            label="事业体"
            extra="决定该用户能看到哪些标准场景。留空表示尚未归类，只可见「全员可见」的场景。"
          >
            <Select<string>
              allowClear
              showSearch
              placeholder="选择事业体（可留空）"
              options={unitOptions}
              optionFilterProp="label"
            />
          </Form.Item>
          <Form.Item
            name="enabled"
            label="状态"
            valuePropName="checked"
            extra="停用后该用户不再匹配任何标准场景可见范围。"
          >
            <Switch checkedChildren="已启用" unCheckedChildren="已停用" />
          </Form.Item>
          <Form.Item name="remark" label="备注" rules={[{ max: 512 }]}>
            <Input.TextArea rows={3} showCount maxLength={512} placeholder="记录该用户的部门、岗位或建档原因。" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={importOpen}
        title="批量导入平台用户"
        okText="开始导入"
        confirmLoading={importUsers.isPending}
        width={680}
        onCancel={() => setImportOpen(false)}
        onOk={() => importUsers.mutate(csv)}
        destroyOnHidden
      >
        <Space orientation="vertical" size="middle" className="full-width">
          <Alert
            type="info"
            showIcon
            title="每行一个用户，格式：平台用户编号,用户名称,事业体 API"
            description="直接从电子表格复制粘贴即可。事业体 API 可留空；已存在的编号会被跳过而不是覆盖，失败的行走不影响其他行。"
          />
          <Input.TextArea
            rows={12}
            value={csv}
            className="scenario-payload-input"
            spellCheck={false}
            aria-label="批量导入内容"
            placeholder={'P1001,张三,SALES_EAST\nP1002,李四,\nP1003,王五,SALES_WEST'}
            onChange={(event) => setCsv(event.target.value)}
          />
          {importResult ? <ImportOutcome result={importResult} /> : null}
        </Space>
      </Modal>
    </PageFrame>
  );
}

function ImportOutcome({ result }: Readonly<{ result: PlatformUserImportResult }>) {
  return (
    <Alert
      type={result.errors.length === 0 && result.skipped === 0 ? 'success' : result.created + result.updated === 0 ? 'error' : 'warning'}
      showIcon
      title={`新增 ${result.created} 条，更新 ${result.updated} 条，跳过 ${result.skipped} 条`}
      description={result.errors.length === 0 ? undefined : (
        <ul className="guidance-list">
          {result.errors.slice(0, 10).map((error) => (
            <li key={error.line}>第 {error.line} 行：{error.message}</li>
          ))}
          {result.errors.length > 10 ? <li>另有 {result.errors.length - 10} 行失败，已省略。</li> : null}
        </ul>
      )}
    />
  );
}

/** The chip shows the human label, but the code is what matched — the tooltip keeps it readable. */
function unitLabel(units: readonly Readonly<{ businessUnitApi: string; label: string }>[], api: string): string {
  const unit = units.find((entry) => entry.businessUnitApi === api);
  // A unit that was deleted or filtered out of the picker still has to render something.
  return unit ? unit.label : `${api}（未在名册中）`;
}

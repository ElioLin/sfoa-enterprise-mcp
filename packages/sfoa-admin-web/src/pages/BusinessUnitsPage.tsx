import { AppstoreOutlined, DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Modal,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useState } from 'react';
import type { BusinessUnitRecord } from '@sfoa/control-plane';
import { adminApi } from '../api/client.js';
import { EmptyState, ErrorState, LoadingState, MutationError } from '../components/QueryState.js';
import { PageFrame } from '../components/PageFrame.js';
import { StatusTag } from '../components/StatusTag.js';
import { formatDateTime } from '../localization.js';

/**
 * DSH-02 business units.
 *
 * A business unit is the unit of visibility for standard scenarios: a scenario is granted to one or
 * more of these, and a caller sees it when its own unit is among the grants. Two rules are surfaced
 * in the UI because they are not visible from a plain form:
 *
 * - `事业体 API` is the matching key and is therefore immutable after creation. It is what every
 *   stored grant compares against, so renaming it would silently revoke every scenario granted
 *   under the old code. Renaming the *display* name is the `标签` field.
 * - deleting is refused while anything still references the unit (the server answers 409). Disabling
 *   is the reversible alternative: the unit stops matching new grants while existing rows keep their
 *   history readable.
 */

type BusinessUnitForm = Readonly<{
  businessUnitApi: string;
  label: string;
  enabled: boolean;
  remark: string | null;
}>;

export default function BusinessUnitsPage() {
  const queryClient = useQueryClient();
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<BusinessUnitRecord | 'create' | null>(null);
  const [form] = Form.useForm<BusinessUnitForm>();
  // Disabled units stay visible here: this is the page that re-enables them. The scope editor on
  // the standard-scenario page asks for the enabled ones only.
  const query = useQuery({ queryKey: ['business-units', 'all'], queryFn: () => adminApi.businessUnits(true) });

  const invalidate = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['business-units'] });
  };

  const save = useMutation({
    mutationFn: (values: BusinessUnitForm) => {
      const body = {
        label: values.label.trim(),
        enabled: values.enabled,
        remark: values.remark?.trim() ? values.remark.trim() : null,
      };
      if (editing === 'create') {
        return adminApi.createBusinessUnit({ ...body, businessUnitApi: values.businessUnitApi.trim() });
      }
      if (!editing) return Promise.reject(new Error('未选择事业体。'));
      return adminApi.updateBusinessUnit(editing.businessUnitApi, { ...body, rowVersion: editing.rowVersion });
    },
    onSuccess: async () => {
      await invalidate();
      setEditing(null);
      form.resetFields();
      void message.success('事业体已保存。');
    },
  });

  const toggleEnabled = useMutation({
    mutationFn: (record: BusinessUnitRecord) => adminApi.updateBusinessUnit(record.businessUnitApi, {
      label: record.label,
      enabled: !record.enabled,
      remark: record.remark,
      rowVersion: record.rowVersion,
    }),
    onSuccess: async (updated) => {
      await invalidate();
      void message.success(updated.enabled
        ? `已启用 ${updated.businessUnitApi}。`
        : `已停用 ${updated.businessUnitApi}，新建的范围授权不会再匹配到它。`);
    },
  });

  const remove = useMutation({
    mutationFn: (record: BusinessUnitRecord) => adminApi.deleteBusinessUnit(record.businessUnitApi, record.rowVersion),
    onSuccess: async () => {
      await invalidate();
      void message.success('事业体已删除。');
    },
  });

  const mutationError = save.error ?? toggleEnabled.error ?? remove.error;

  const openCreate = (): void => {
    form.setFieldsValue({ businessUnitApi: '', label: '', enabled: true, remark: null });
    setEditing('create');
  };

  const openEdit = (record: BusinessUnitRecord): void => {
    form.setFieldsValue({
      businessUnitApi: record.businessUnitApi,
      label: record.label,
      enabled: record.enabled,
      remark: record.remark,
    });
    setEditing(record);
  };

  const confirmDelete = (record: BusinessUnitRecord): void => {
    modal.confirm({
      title: '删除事业体？',
      content: (
        <Space orientation="vertical" size="small" className="full-width">
          <Typography.Text>
            将被删除：<strong>{record.label}</strong>（<code>{record.businessUnitApi}</code>）
          </Typography.Text>
          <ul className="guidance-list">
            <li>仍有平台用户或标准场景引用该事业体时，服务端会拒绝删除。</li>
            <li>若只是暂时不参与授权，请改为「停用」，历史记录仍可追溯。</li>
          </ul>
          <Typography.Text type="danger" strong>删除后该事业体 API 可被重新创建，但不会自动恢复旧的授权关系。</Typography.Text>
        </Space>
      ),
      okText: '确认删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => remove.mutateAsync(record),
    });
  };

  const records = query.data?.items ?? [];

  return (
    <PageFrame
      title="事业体管理"
      description="维护事业体名册。标准场景按事业体下发可见范围，权限匹配统一使用事业体 API。"
      action={
        <Space wrap>
          <Button type="primary" aria-label="新建事业体" icon={<PlusOutlined />} onClick={openCreate}>新建事业体</Button>
          <Button aria-label="刷新事业体列表" icon={<ReloadOutlined />} loading={query.isFetching} onClick={() => void query.refetch()}>刷新</Button>
        </Space>
      }
    >
      <Space orientation="vertical" size="middle" className="full-width">
        <MutationError error={mutationError} />
        <Alert
          type="info"
          showIcon
          title="事业体 API 是权限匹配的唯一依据"
          description="保存后不可修改的「事业体 API」用于和平台用户档案、标准场景授权做精确匹配；「标签」只是展示名称，可随时改名。停用的事业体不再出现在标准场景的范围选择器中。"
        />

        {query.isPending ? <LoadingState /> : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <div className="surface-card">
            {records.length === 0 ? (
              <EmptyState
                description="尚未配置任何事业体。"
                action={<Button type="primary" onClick={openCreate}>新建第一个事业体</Button>}
              />
            ) : (
              <Table<BusinessUnitRecord>
                rowKey="id"
                pagination={false}
                dataSource={[...records]}
                scroll={{ x: 980 }}
                columns={[
                  {
                    title: '事业体 API', dataIndex: 'businessUnitApi', width: 200,
                    render: (value: string) => (
                      <Space size={6}>
                        <AppstoreOutlined />
                        <Typography.Text code copyable>{value}</Typography.Text>
                      </Space>
                    ),
                  },
                  {
                    title: '标签', dataIndex: 'label', width: 200,
                    render: (value: string) => <Typography.Text strong>{value}</Typography.Text>,
                  },
                  {
                    title: '状态', dataIndex: 'enabled', width: 130,
                    render: (value: boolean, record) => (
                      <Space size={6}>
                        <Tooltip title={value ? '点击停用：新授权不再匹配该事业体' : '点击启用：恢复参与授权匹配'}>
                          <Switch
                            size="small"
                            checked={value}
                            aria-label={`启用状态 ${record.businessUnitApi}`}
                            loading={toggleEnabled.isPending && toggleEnabled.variables?.id === record.id}
                            onChange={() => toggleEnabled.mutate(record)}
                          />
                        </Tooltip>
                        <StatusTag label={value ? 'ENABLED' : 'DISABLED'} />
                      </Space>
                    ),
                  },
                  {
                    title: '备注', dataIndex: 'remark', width: 260, ellipsis: true,
                    render: (value: string | null) => value || <Typography.Text type="secondary">—</Typography.Text>,
                  },
                  { title: '最后更新', dataIndex: 'updatedAt', width: 180, render: formatDateTime },
                  {
                    title: '操作', fixed: 'right', width: 170,
                    render: (_value, record) => (
                      <Space size="small">
                        <Button
                          icon={<EditOutlined />}
                          aria-label={`编辑 ${record.businessUnitApi}`}
                          onClick={() => openEdit(record)}
                        >编辑</Button>
                        <Button
                          danger
                          icon={<DeleteOutlined />}
                          aria-label={`删除 ${record.businessUnitApi}`}
                          onClick={() => confirmDelete(record)}
                        >删除</Button>
                      </Space>
                    ),
                  },
                ]}
              />
            )}
            <Typography.Paragraph type="secondary" className="table-pagination">
              共 {records.length} 个事业体。
            </Typography.Paragraph>
          </div>
        )}
      </Space>

      <Modal
        open={editing !== null}
        title={editing === 'create' ? '新建事业体' : '编辑事业体'}
        okText="保存事业体"
        confirmLoading={save.isPending}
        onCancel={() => { setEditing(null); save.reset(); }}
        onOk={() => void form.submit()}
        destroyOnHidden
      >
        <Form<BusinessUnitForm> form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <Form.Item
            name="businessUnitApi"
            label="事业体 API"
            extra="权限匹配的唯一依据，保存后不可修改。仅允许字母、数字、点、下划线、冒号与连字符，且以字母或数字开头。"
            rules={[
              { required: true, whitespace: true, message: '请输入事业体 API。' },
              {
                pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u,
                message: '仅允许字母、数字、点、下划线、冒号与连字符（≤64 字符），且以字母或数字开头。',
              },
            ]}
          >
            <Input autoComplete="off" disabled={editing !== 'create'} placeholder="例如 SALES_EAST" />
          </Form.Item>
          <Form.Item
            name="label"
            label="标签"
            extra="展示用名称，可随时修改，不影响任何已保存的授权关系。"
            rules={[{ required: true, whitespace: true, message: '请输入标签。' }, { max: 128 }]}
          >
            <Input autoComplete="off" showCount maxLength={128} placeholder="例如 华东销售事业体" />
          </Form.Item>
          <Form.Item
            name="enabled"
            label="状态"
            valuePropName="checked"
            extra="停用后不再出现在标准场景的范围选择器中，已有授权关系保持不变。"
          >
            <Switch checkedChildren="已启用" unCheckedChildren="已停用" />
          </Form.Item>
          <Form.Item name="remark" label="备注" rules={[{ max: 512 }]}>
            <Input.TextArea rows={3} showCount maxLength={512} placeholder="记录该事业体的归属与用途。" />
          </Form.Item>
        </Form>
      </Modal>
    </PageFrame>
  );
}

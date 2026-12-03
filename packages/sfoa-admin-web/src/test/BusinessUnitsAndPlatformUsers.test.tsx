import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BusinessUnitsPage from '../pages/BusinessUnitsPage.js';
import PlatformUsersPage from '../pages/PlatformUsersPage.js';
import { asFetchMock, jsonResponse, renderAdmin } from './helpers.js';

const NOW = '2026-09-01T08:00:00.000Z';

function businessUnit(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    id: '7',
    businessUnitApi: 'SALES_EAST',
    label: '华东销售事业体',
    enabled: true,
    remark: null,
    rowVersion: '1',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function platformUser(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    id: '11',
    platformUserId: 'P1001',
    userName: '张三',
    businessUnitApi: 'SALES_EAST',
    enabled: true,
    source: 'MANUAL',
    remark: null,
    rowVersion: '1',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function userPage(users: readonly unknown[]) {
  return {
    items: users,
    limit: 25,
    offset: 0,
    count: users.length,
    hasMore: false,
    nextOffset: null,
    total: users.length,
  };
}

describe('DSH-02 business-unit register', () => {
  it('lists units with their immutable API and creates one through the API', async () => {
    let posted: Readonly<Record<string, unknown>> | null = null;
    const fetchMock = asFetchMock((url, init) => {
      if (url.pathname.endsWith('/business-units') && init.method === 'POST') {
        posted = JSON.parse(String(init.body)) as Readonly<Record<string, unknown>>;
        return jsonResponse(businessUnit({ businessUnitApi: 'SALES_WEST', label: '华西销售事业体' }), 201);
      }
      if (url.pathname.endsWith('/business-units')) return jsonResponse({ items: [businessUnit()] });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAdmin(<BusinessUnitsPage />);

    expect(await screen.findByRole('heading', { level: 2, name: '事业体管理' })).toBeInTheDocument();
    const row = (await screen.findByText('SALES_EAST')).closest('tr');
    if (!(row instanceof HTMLElement)) throw new Error('the business-unit row did not render');
    expect(within(row).getByText('华东销售事业体')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '新建事业体' }));
    const apiInput = screen.getByLabelText('事业体 API');
    expect(apiInput).not.toBeDisabled();
    await user.type(apiInput, 'SALES_WEST');
    await user.type(screen.getByLabelText('标签'), '华西销售事业体');
    await user.click(screen.getByRole('button', { name: '保存事业体' }));

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({ businessUnitApi: 'SALES_WEST', label: '华西销售事业体', enabled: true });
  });

  it('locks the API field on edit because stored grants compare against it', async () => {
    const fetchMock = asFetchMock((url) => (url.pathname.endsWith('/business-units')
      ? jsonResponse({ items: [businessUnit()] })
      : jsonResponse({})));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAdmin(<BusinessUnitsPage />);

    await user.click(await screen.findByRole('button', { name: '编辑 SALES_EAST' }));
    expect(screen.getByLabelText('事业体 API')).toBeDisabled();
    expect(screen.getByLabelText('标签')).toHaveValue('华东销售事业体');
  });
});

describe('DSH-02 platform-user register', () => {
  it('shows the unit and creation source, and keeps the id immutable on edit', async () => {
    const fetchMock = asFetchMock((url) => {
      if (url.pathname.endsWith('/platform-users')) return jsonResponse(userPage([platformUser()]));
      if (url.pathname.endsWith('/business-units')) return jsonResponse({ items: [businessUnit()] });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAdmin(<PlatformUsersPage />);

    expect(await screen.findByRole('heading', { level: 2, name: '用户与事业体' })).toBeInTheDocument();
    const row = (await screen.findByText('P1001')).closest('tr');
    if (!(row instanceof HTMLElement)) throw new Error('the platform-user row did not render');
    expect(within(row).getByText('张三')).toBeInTheDocument();
    expect(within(row).getByText('华东销售事业体')).toBeInTheDocument();
    expect(within(row).getByText('手工建档')).toBeInTheDocument();
    expect(screen.getByText('第 1–1 条，共 1 条')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '编辑 P1001' }));
    expect(screen.getByLabelText('平台用户编号')).toBeDisabled();
    expect(screen.getByLabelText('用户名称')).toHaveValue('张三');
  });

  it('bulk-imports a pasted block and reports per-line failures', async () => {
    let imported = '';
    const fetchMock = asFetchMock((url, init) => {
      if (url.pathname.endsWith('/platform-users/import')) {
        imported = String((JSON.parse(String(init.body)) as { csv: string }).csv);
        return jsonResponse({
          created: 1,
          updated: 0,
          skipped: 1,
          errors: [{ line: 2, message: 'P1003 is missing a user name.' }],
        });
      }
      if (url.pathname.endsWith('/platform-users')) return jsonResponse(userPage([platformUser()]));
      if (url.pathname.endsWith('/business-units')) return jsonResponse({ items: [businessUnit()] });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAdmin(<PlatformUsersPage />);

    await user.click(await screen.findByRole('button', { name: '批量导入平台用户' }));
    const textarea = screen.getByLabelText('批量导入内容');
    await user.click(textarea);
    await user.paste('P1002,李四,SALES_EAST\nP1003,');
    await user.click(screen.getByRole('button', { name: '开始导入' }));

    await waitFor(() => expect(imported).toContain('P1002,李四,SALES_EAST'));
    // The outcome is per line: a failed row must be named rather than only counted.
    expect(await screen.findByText(/第 2 行：P1003 is missing a user name\./u)).toBeInTheDocument();
    // Both the toast and the in-dialog summary state the totals; either is enough.
    expect(screen.getAllByText(/新增 1 条，更新 0 条，跳过 1 条/u).length).toBeGreaterThan(0);
  });
});

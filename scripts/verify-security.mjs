import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/package.json`);
const { Client } = require('pg');
const fileEnv = fs.existsSync('.env')
  ? Object.fromEntries(
      fs
        .readFileSync('.env', 'utf8')
        .split(/\r?\n/)
        .filter((line) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(line))
        .map((line) => {
          const index = line.indexOf('=');
          return [line.slice(0, index), line.slice(index + 1).replace(/^['"]|['"]$/g, '')];
        })
    )
  : {};
const databaseUrl = process.env.DATABASE_URL || fileEnv.DATABASE_URL;
const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:4028';
const stamp = Date.now();
const tenantIds = [];

function businessDateKey(value) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

if (!databaseUrl) throw new Error('DATABASE_URL is required for integration-test cleanup');

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { Origin: baseUrl, ...(options.headers ?? {}) },
  });
  return { response, body: await response.json() };
}

async function register(label) {
  const result = await request('/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `192.0.2.${label}-${stamp}`,
    },
    body: JSON.stringify({
      businessName: `Security Test ${label} ${stamp}`,
      ownerName: `Owner ${label}`,
      email: `security-${label}-${stamp}@example.test`,
      phone: label === 'a' ? '08000000001' : '08000000002',
      password: 'Strong!Audit123',
      confirmPassword: 'Strong!Audit123',
      agreeTerms: true,
    }),
  });
  assert.equal(result.response.status, 201);
  tenantIds.push(result.body.tenant.id);
  const unverifiedLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `security-${label}-${stamp}@example.test`,
      password: 'Strong!Audit123',
      remember: false,
    }),
  });
  assert.equal(unverifiedLogin.response.status, 403);
  assert.equal(unverifiedLogin.body.code, 'EMAIL_NOT_VERIFIED');
  await cleanupClient.query(
    'UPDATE pos_app_users SET email_verified_at = now() WHERE tenant_id = $1',
    [result.body.tenant.id]
  );
  const verifiedLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `security-${label}-${stamp}@example.test`,
      password: 'Strong!Audit123',
      remember: false,
    }),
  });
  assert.equal(verifiedLogin.response.status, 200);
  return {
    cookie: verifiedLogin.response.headers.get('set-cookie').split(';')[0],
    tenant: result.body.tenant,
  };
}

async function authenticated(path, cookie, body, method = body ? 'POST' : 'GET') {
  return request(path, {
    method,
    headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const cleanupClient = new Client({ connectionString: databaseUrl });
await cleanupClient.connect();
try {
  const health = await request('/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.body.status, 'ok');
  assert.equal(health.body.database, 'ok');

  const unauthenticated = await request('/api/pos-store?store=users');
  assert.equal(unauthenticated.response.status, 401);
  assert.equal(unauthenticated.body.code, 'UNAUTHENTICATED');

  const [companyA, companyB] = await Promise.all([register('a'), register('b')]);
  assert.notEqual(companyA.tenant.slug, companyB.tenant.slug);
  // Registration intentionally creates accounts without a renewal timestamp.
  // Activate only these disposable integration-test tenants before exercising
  // subscription-protected commands.
  const testRenewal = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await cleanupClient.query(
    `UPDATE pos_tenant_records
     SET data = data || jsonb_build_object(
       'subscriptionStatus', 'active',
       'subscriptionRenewsAt', $2::text
     )
     WHERE tenant_id = ANY($1::text[])
       AND store_name = 'settings' AND record_id = 'settings'`,
    [[companyA.tenant.id, companyB.tenant.id], testRenewal]
  );
  const duplicateOwnerRegistration = await request('/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `192.0.2.duplicate-${stamp}`,
    },
    body: JSON.stringify({
      businessName: `Duplicate Security Test ${stamp}`,
      ownerName: 'Duplicate Owner',
      email: `security-a-${stamp}@example.test`,
      phone: '08000000001',
      password: 'Strong!Audit123',
      confirmPassword: 'Strong!Audit123',
      agreeTerms: true,
    }),
  });
  assert.equal(duplicateOwnerRegistration.response.status, 409);
  assert.equal(duplicateOwnerRegistration.body.code, 'ACCOUNT_EXISTS');
  let duplicateEmailError;
  try {
    await cleanupClient.query(
      `UPDATE pos_app_users target
       SET email = source.email
       FROM pos_app_users source
       WHERE target.tenant_id = $2 AND source.tenant_id = $1`,
      [companyA.tenant.id, companyB.tenant.id]
    );
  } catch (error) {
    duplicateEmailError = error;
  }
  assert.equal(duplicateEmailError?.code, '23505');
  assert.equal(duplicateEmailError?.constraint, 'pos_app_users_global_email_unique');
  const verificationUser = await cleanupClient.query(
    'SELECT id FROM pos_app_users WHERE tenant_id = $1 LIMIT 1',
    [companyB.tenant.id]
  );
  const verificationToken = randomBytes(32).toString('base64url');
  await cleanupClient.query(
    'UPDATE pos_app_users SET email_verified_at = NULL WHERE tenant_id = $1 AND id = $2',
    [companyB.tenant.id, verificationUser.rows[0].id]
  );
  await cleanupClient.query(
    `INSERT INTO pos_email_verification_tokens
      (id, tenant_id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '24 hours')`,
    [
      randomUUID(),
      companyB.tenant.id,
      verificationUser.rows[0].id,
      createHash('sha256').update(verificationToken).digest('hex'),
    ]
  );
  const verification = await request('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: verificationToken }),
  });
  assert.equal(verification.response.status, 200);
  const verificationReplay = await request('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: verificationToken }),
  });
  assert.equal(verificationReplay.response.status, 400);
  assert.equal(verificationReplay.body.code, 'INVALID_VERIFICATION_TOKEN');
  const emailOnlyLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `security-a-${stamp}@example.test`,
      password: 'Strong!Audit123',
      remember: false,
    }),
  });
  assert.equal(emailOnlyLogin.response.status, 200);
  assert.equal(emailOnlyLogin.body.tenant.id, companyA.tenant.id);
  const nativeLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Origin: baseUrl,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      email: `security-a-${stamp}@example.test`,
      password: 'Strong!Audit123',
    }),
  });
  assert.equal(nativeLogin.status, 303);
  assert.equal(nativeLogin.headers.get('location'), `${baseUrl}/dashboard`);
  const nativeCookie = nativeLogin.headers.get('set-cookie').split(';')[0];
  const nativeSession = await authenticated('/api/auth/session', nativeCookie);
  assert.equal(nativeSession.response.status, 200);
  assert.equal(nativeSession.body.tenant.id, companyA.tenant.id);
  const unknownLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `missing-${stamp}@example.test`,
      password: 'Wrong!Password123',
      remember: false,
    }),
  });
  assert.equal(unknownLogin.response.status, 401);
  assert.match(unknownLogin.body.error, /email or phone number or password is incorrect/i);
  const sharedId = `shared-product-${stamp}`;
  const product = (name) => ({
    id: sharedId,
    name,
    genericName: '',
    sku: `SHARED-SKU-${stamp}`,
    barcode: '',
    category: 'General',
    supplier: '',
    batchLot: '',
    currentQty: 5,
    reorderLevel: 1,
    unitCost: 2,
    sellingPrice: 10,
    expiryDate: '',
    productStatus: 'active',
    stockStatus: 'in-stock',
    updatedAt: new Date().toISOString(),
  });
  const writes = await Promise.all([
    authenticated('/api/commands/stock-adjustment', companyA.cookie, {
      operationId: `create-a-${stamp}`,
      idempotencyKey: `create-a:${stamp}`,
      product: product('Company A Product'),
      quantityDelta: 5,
    }),
    authenticated('/api/commands/stock-adjustment', companyB.cookie, {
      operationId: `create-b-${stamp}`,
      idempotencyKey: `create-b:${stamp}`,
      product: product('Company B Product'),
      quantityDelta: 5,
    }),
  ]);
  assert.deepEqual(
    writes.map((result) => result.response.status),
    [200, 200]
  );
  const [readA, readB, usersA] = await Promise.all([
    authenticated(`/api/pos-store?store=inventory&ids=${sharedId}`, companyA.cookie),
    authenticated(`/api/pos-store?store=inventory&ids=${sharedId}`, companyB.cookie),
    authenticated('/api/pos-store?store=users', companyA.cookie),
  ]);
  assert.equal(readA.body[0].name, 'Company A Product');
  assert.equal(readB.body[0].name, 'Company B Product');
  assert.equal(
    usersA.body.some(
      (user) => user.passwordHash || user.passwordSalt || user.newPassword || user.pin
    ),
    false
  );

  await cleanupClient.query(
    `UPDATE pos_tenant_records
     SET data = jsonb_set(data, '{subscriptionPlanId}', '"pro"'::jsonb, true)
     WHERE tenant_id = $1 AND store_name = 'settings' AND record_id = 'settings'`,
    [companyA.tenant.id]
  );
  const cashierEmail = `cashier-${stamp}@example.test`;
  const cashierCreate = await authenticated(
    '/api/pos-store?store=users',
    companyA.cookie,
    {
      id: `cashier-${stamp}`,
      name: 'Restricted Cashier',
      email: cashierEmail,
      role: 'cashier',
      permissions: ['dashboard', 'checkout'],
      status: 'active',
      pin: '',
      newPassword: 'Strong!Cashier123',
      createdAt: new Date().toISOString(),
    },
    'PUT'
  );
  assert.equal(cashierCreate.response.status, 200);
  const deviceOnlyQueue = await authenticated('/api/pos-store?store=syncQueue', companyA.cookie);
  assert.equal(deviceOnlyQueue.response.status, 400);
  assert.equal(deviceOnlyQueue.body.code, 'UNKNOWN_STORE');

  const managerEmail = `manager-${stamp}@example.test`;
  const managerCreate = await authenticated(
    '/api/pos-store?store=users',
    companyA.cookie,
    {
      id: `manager-${stamp}`,
      name: 'Delegated Manager',
      email: managerEmail,
      role: 'manager',
      permissions: ['users'],
      status: 'active',
      pin: '',
      newPassword: 'Strong!Manager123',
      createdAt: new Date().toISOString(),
    },
    'PUT'
  );
  assert.equal(managerCreate.response.status, 200);
  const managerLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: managerEmail, password: 'Strong!Manager123', remember: false }),
  });
  assert.equal(managerLogin.response.status, 200);
  const managerCookie = managerLogin.response.headers.get('set-cookie').split(';')[0];
  const privilegeEscalation = await authenticated(
    '/api/pos-store?store=users',
    managerCookie,
    {
      id: `escalation-${stamp}`,
      name: 'Escalation Attempt',
      email: `escalation-${stamp}@example.test`,
      role: 'cashier',
      permissions: ['refunds'],
      status: 'active',
      pin: '',
      newPassword: 'Strong!Escalation123',
      createdAt: new Date().toISOString(),
    },
    'PUT'
  );
  assert.equal(privilegeEscalation.response.status, 403);
  assert.equal(privilegeEscalation.body.code, 'PERMISSION_ESCALATION_FORBIDDEN');

  const reportViewerEmail = `report-viewer-${stamp}@example.test`;
  const reportViewerCreate = await authenticated(
    '/api/pos-store?store=users',
    companyA.cookie,
    {
      id: `report-viewer-${stamp}`,
      name: 'Read Only Report Viewer',
      email: reportViewerEmail,
      role: 'viewer',
      permissions: ['view-only'],
      status: 'active',
      pin: '',
      newPassword: 'Strong!Reporter123',
      createdAt: new Date().toISOString(),
    },
    'PUT'
  );
  assert.equal(reportViewerCreate.response.status, 200);
  const reportViewerLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: reportViewerEmail,
      password: 'Strong!Reporter123',
      remember: false,
    }),
  });
  assert.equal(reportViewerLogin.response.status, 200);
  const reportViewerCookie = reportViewerLogin.response.headers.get('set-cookie').split(';')[0];
  const [reportUsers, reportInventory, reportInventoryMetrics, reportSettings, emptySalesReport] =
    await Promise.all([
      authenticated('/api/pos-store?store=users', reportViewerCookie),
      authenticated(`/api/pos-store?store=inventory&ids=${sharedId}`, reportViewerCookie),
      authenticated('/api/pos-store?store=inventory&metrics=true', reportViewerCookie),
      authenticated('/api/pos-store?store=settings', reportViewerCookie),
      authenticated('/api/pos-store?store=sales&report=sales&limit=10', reportViewerCookie),
    ]);
  assert.equal(reportUsers.response.status, 200);
  assert.equal(
    reportUsers.body.some((user) => user.name === 'Restricted Cashier'),
    true
  );
  assert.equal(
    reportUsers.body.some((user) => user.name === 'Delegated Manager'),
    true
  );
  assert.equal(
    reportUsers.body.some((user) => user.name === 'Owner b'),
    false
  );
  assert.equal(
    reportUsers.body
      .filter((user) => user.id !== `report-viewer-${stamp}`)
      .every((user) => user.email === '' && user.permissions.length === 0 && user.pin === ''),
    true
  );
  assert.equal(reportInventory.response.status, 200);
  assert.equal(reportInventory.body[0].unitCost, 2);
  assert.equal(reportInventoryMetrics.response.status, 200);
  assert.equal(reportInventoryMetrics.body.totalValue, 10);
  assert.equal(reportInventoryMetrics.body.potentialProfit, 40);
  assert.equal(reportSettings.response.status, 200);
  assert.equal(reportSettings.body[0].businessName, companyA.tenant.name);
  assert.equal('paystackCustomerCode' in reportSettings.body[0], false);
  assert.equal(emptySalesReport.response.status, 200);
  const reportViewerWrite = await authenticated(
    '/api/commands/stock-adjustment',
    reportViewerCookie,
    {
      operationId: `report-viewer-write-${stamp}`,
      idempotencyKey: `report-viewer-write:${stamp}`,
      product: product('Company A Product'),
      quantityDelta: 1,
      reason: 'Permission regression check',
    }
  );
  assert.equal(reportViewerWrite.response.status, 403);
  assert.equal(reportViewerWrite.body.code, 'FORBIDDEN');

  const cashierLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: cashierEmail,
      password: 'Strong!Cashier123',
      remember: false,
    }),
  });
  assert.equal(cashierLogin.response.status, 200);
  const cashierCookie = cashierLogin.response.headers.get('set-cookie').split(';')[0];
  const [cashierRawSales, cashierSalesReport, cashierMetrics] = await Promise.all([
    authenticated('/api/pos-store?store=sales&limit=10', cashierCookie),
    authenticated('/api/pos-store?store=sales&report=sales&limit=10', cashierCookie),
    authenticated('/api/pos-store?store=sales&metrics=true', cashierCookie),
  ]);
  assert.equal(cashierRawSales.response.status, 403);
  assert.equal(cashierSalesReport.response.status, 403);
  assert.equal(cashierMetrics.response.status, 200);
  assert.equal(cashierMetrics.body.grossProfit, 0);
  assert.equal(cashierMetrics.body.expenses, 0);
  assert.equal(cashierMetrics.body.netProfit, 0);
  const forbiddenCreditSale = await authenticated('/api/commands/sale', cashierCookie, {
    operationId: `cashier-credit-${stamp}`,
    idempotencyKey: `cashier-credit:${stamp}`,
    items: [
      { inventoryItemId: sharedId, quantity: 1, discount: 0, unitPrice: 10, saleUnit: 'piece' },
    ],
    paymentMethod: 'credit',
    cashTendered: 0,
  });
  assert.equal(forbiddenCreditSale.response.status, 403);
  assert.equal(forbiddenCreditSale.body.code, 'FORBIDDEN');
  const malformedCurrencySale = await authenticated('/api/commands/sale', companyA.cookie, {
    operationId: `malformed-currency-${stamp}`,
    idempotencyKey: `malformed-currency:${stamp}`,
    items: [{ inventoryItemId: sharedId, quantity: 1, discount: 0, unitPrice: 10.001 }],
    paymentMethod: 'cash',
    cashTendered: 10.001,
  });
  assert.equal(malformedCurrencySale.response.status, 400);
  assert.equal(malformedCurrencySale.body.code, 'VALIDATION_ERROR');
  const changedPassword = 'Changed!Cashier456';
  const passwordChange = await authenticated('/api/auth/change-password', cashierCookie, {
    currentPassword: 'Strong!Cashier123',
    newPassword: changedPassword,
  });
  assert.equal(passwordChange.response.status, 200);
  const oldCashierLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: cashierEmail,
      password: 'Strong!Cashier123',
      remember: false,
    }),
  });
  assert.equal(oldCashierLogin.response.status, 401);
  const changedCashierLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: cashierEmail,
      password: changedPassword,
      remember: false,
    }),
  });
  assert.equal(changedCashierLogin.response.status, 200);

  const companyBUser = await cleanupClient.query(
    'SELECT id, email FROM pos_app_users WHERE tenant_id = $1 LIMIT 1',
    [companyB.tenant.id]
  );
  const resetToken = randomBytes(32).toString('base64url');
  await cleanupClient.query(
    `INSERT INTO pos_password_reset_tokens
      (id, tenant_id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '30 minutes')`,
    [
      randomUUID(),
      companyB.tenant.id,
      companyBUser.rows[0].id,
      createHash('sha256').update(resetToken).digest('hex'),
    ]
  );
  const resetPassword = 'Reset!Owner789';
  const completedReset = await request('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: resetToken, password: resetPassword }),
  });
  assert.equal(completedReset.response.status, 200);
  const resetReplay = await request('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: resetToken, password: 'Another!Owner789' }),
  });
  assert.equal(resetReplay.response.status, 400);
  assert.equal(resetReplay.body.code, 'INVALID_RESET_TOKEN');
  const revokedCompanyBSession = await authenticated('/api/auth/session', companyB.cookie);
  assert.equal(revokedCompanyBSession.response.status, 401);
  const resetLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: companyBUser.rows[0].email,
      password: resetPassword,
      remember: false,
    }),
  });
  assert.equal(resetLogin.response.status, 200);
  companyB.cookie = resetLogin.response.headers.get('set-cookie').split(';')[0];

  const forbiddenRefund = await authenticated('/api/commands/refund', cashierCookie, {
    operationId: `cashier-refund-${stamp}`,
    saleId: 'not-authorized',
    reason: 'Permission regression check',
  });
  assert.equal(forbiddenRefund.response.status, 403);
  assert.equal(forbiddenRefund.body.code, 'FORBIDDEN');

  const businessDate = businessDateKey(Date.now());
  const shiftId = `shift-${stamp}`;
  const openedShift = await authenticated('/api/commands/sales-shift', companyA.cookie, {
    action: 'open',
    businessDate,
    shiftId,
    openingCash: 0,
    openingPurpose: 'Security integration test',
  });
  assert.equal(openedShift.response.status, 201);
  const activeShiftId = openedShift.body.id;
  assert.equal(typeof activeShiftId, 'string');

  const commands = Array.from({ length: 10 }, (_, index) => ({
    operationId: `sale-${stamp}-${index}`,
    idempotencyKey: `sale:${stamp}:${index}`,
    items: [
      { inventoryItemId: sharedId, quantity: 1, discount: 0, unitPrice: 10, saleUnit: 'piece' },
    ],
    paymentMethod: 'cash',
    cashTendered: 10,
    shiftId: activeShiftId,
  }));
  const sales = await Promise.all(
    commands.map((command) => authenticated('/api/commands/sale', companyA.cookie, command))
  );
  const successfulSales = sales.filter((result) => result.response.status === 201).length;
  const rejectedSales = sales.filter((result) => result.response.status === 409).length;
  assert.equal(
    successfulSales,
    5,
    `Concurrent sale results: ${JSON.stringify(
      sales.map((result) => ({ status: result.response.status, body: result.body }))
    )}`
  );
  assert.equal(rejectedSales, 5);
  const acceptedIndex = sales.findIndex((result) => result.response.status === 201);
  const reportCashier = (
    await cleanupClient.query(
      `SELECT id, name
       FROM pos_app_users
       WHERE tenant_id = $1 AND role = 'owner'
       LIMIT 1`,
      [companyA.tenant.id]
    )
  ).rows[0];
  // Older imports can retain an obsolete cashier id even though the cashier
  // name is still correct. The strict report must safely recover that sale by
  // a unique tenant-scoped name match instead of returning a false zero.
  await cleanupClient.query(
    `UPDATE pos_tenant_sales
     SET data = jsonb_set(data, '{cashierId}', to_jsonb($3::text), true),
         status = 'paid'
     WHERE tenant_id = $1 AND id = $2`,
    [companyA.tenant.id, sales[acceptedIndex].body.sale.id, `legacy-cashier-${stamp}`]
  );
  const [completeSalesReport, completeCashierReport, completeReportMetrics] = await Promise.all([
    authenticated('/api/pos-store?store=sales&report=sales&limit=10', reportViewerCookie),
    authenticated(
      '/api/pos-store?store=sales&report=sales-by-cashier&limit=10',
      reportViewerCookie
    ),
    authenticated('/api/pos-store?store=sales&metrics=true', reportViewerCookie),
  ]);
  assert.equal(completeSalesReport.response.status, 200);
  assert.equal(completeSalesReport.body.rows.length, 5);
  assert.equal(completeSalesReport.body.rows[0].items[0].unitCost, 2);
  assert.equal(completeCashierReport.response.status, 200);
  assert.equal(
    completeCashierReport.body.rows.some((row) => row.cashier === 'Owner a'),
    true
  );
  assert.equal(completeCashierReport.body.rows[0].profit > 0, true);
  assert.equal(completeReportMetrics.response.status, 200);
  assert.equal(completeReportMetrics.body.grossProfit, 40);
  assert.equal(completeReportMetrics.body.netProfit, 40);
  const reportSale = completeSalesReport.body.rows[0];
  const reportDate = businessDateKey(reportSale.timestamp);
  assert.equal(typeof reportSale.cashierId, 'string');
  const [strictCashierRange, excludedCashierRange] = await Promise.all([
    authenticated(
      `/api/pos-store?store=sales&report=sales-by-cashier-detail&cashierId=${encodeURIComponent(`legacy-cashier-${stamp}`)}&cashierName=${encodeURIComponent(reportCashier.name)}&from=${reportDate}&to=${reportDate}&limit=10`,
      reportViewerCookie
    ),
    authenticated(
      `/api/pos-store?store=sales&report=sales-by-cashier-detail&cashierId=${encodeURIComponent(reportCashier.id)}&cashierName=${encodeURIComponent(reportCashier.name)}&from=2000-01-01&to=2000-01-01&limit=10`,
      reportViewerCookie
    ),
  ]);
  assert.equal(strictCashierRange.response.status, 200);
  assert.equal(strictCashierRange.body.rows.length, 5);
  assert.equal(strictCashierRange.body.diagnostics.resolvedCashierId, reportCashier.id);
  assert.equal(strictCashierRange.body.diagnostics.matchedCompletedSales, 5);
  assert.equal(
    strictCashierRange.body.rows.every(
      (sale) =>
        sale.cashier === reportCashier.name && businessDateKey(sale.timestamp) === reportDate
    ),
    true
  );
  assert.equal(excludedCashierRange.response.status, 200);
  assert.equal(excludedCashierRange.body.rows.length, 0);
  const replay = await authenticated(
    '/api/commands/sale',
    companyA.cookie,
    commands[acceptedIndex]
  );
  assert.equal(replay.response.status, 201);
  assert.equal(replay.body.sale.transactionId, sales[acceptedIndex].body.sale.transactionId);
  const finalStock = await authenticated(
    `/api/pos-store?store=inventory&ids=${sharedId}`,
    companyA.cookie
  );
  assert.equal(finalStock.body[0].currentQty, 0);

  const concurrentRefunds = await Promise.all(
    [0, 1].map((index) =>
      authenticated('/api/commands/refund', companyA.cookie, {
        operationId: `refund-race-${stamp}-${index}`,
        saleId: sales[acceptedIndex].body.sale.id,
        reason: `Refund race test ${index}`,
      })
    )
  );
  assert.equal(concurrentRefunds.filter((result) => result.response.status === 200).length, 1);
  assert.equal(concurrentRefunds.filter((result) => result.response.status === 409).length, 1);
  const refundedStock = await authenticated(
    `/api/pos-store?store=inventory&ids=${sharedId}`,
    companyA.cookie
  );
  assert.equal(refundedStock.body[0].currentQty, 1);

  // Simulate the ordered replay of 20 sales accumulated during a short outage.
  const replayProductId = `offline-replay-${stamp}`;
  const replayProduct = {
    ...product('Offline Replay Product'),
    id: replayProductId,
    sku: `OFFLINE-REPLAY-${stamp}`,
    currentQty: 30,
  };
  const replayProductCreate = await authenticated(
    '/api/commands/stock-adjustment',
    companyA.cookie,
    {
      operationId: `offline-product-${stamp}`,
      idempotencyKey: `offline-product:${stamp}`,
      product: replayProduct,
      quantityDelta: 30,
    }
  );
  assert.equal(replayProductCreate.response.status, 200);
  const offlineSales = [];
  for (let index = 0; index < 20; index += 1) {
    offlineSales.push(
      await authenticated('/api/commands/sale', companyA.cookie, {
        operationId: `offline-sale-${stamp}-${index}`,
        idempotencyKey: `offline-sale:${stamp}:${index}`,
        items: [
          {
            inventoryItemId: replayProductId,
            quantity: 1,
            discount: 0,
            unitPrice: 10,
            saleUnit: 'piece',
          },
        ],
        paymentMethod: 'cash',
        cashTendered: 10,
        shiftId: activeShiftId,
      })
    );
  }
  assert.equal(
    offlineSales.every((result) => result.response.status === 201),
    true
  );
  assert.equal(new Set(offlineSales.map((result) => result.body.sale.transactionId)).size, 20);
  const [
    companyASalesReport,
    companyAStockBalanceReport,
    companyBSalesReport,
    companyBProductReport,
    companyBMetrics,
  ] = await Promise.all([
    authenticated('/api/pos-store?store=sales&report=sales&limit=100', companyA.cookie),
    authenticated(
      '/api/pos-store?store=sales&report=sales-stock-balance&limit=100',
      companyA.cookie
    ),
    authenticated('/api/pos-store?store=sales&report=sales&limit=100', companyB.cookie),
    authenticated('/api/pos-store?store=sales&report=sales-by-product&limit=100', companyB.cookie),
    authenticated('/api/pos-store?store=sales&metrics=true', companyB.cookie),
  ]);
  const replayTransactionIds = new Set(
    offlineSales.map((result) => result.body.sale.transactionId)
  );
  for (const [label, result] of [
    ['company A sales report', companyASalesReport],
    ['company A stock balance report', companyAStockBalanceReport],
    ['company B sales report', companyBSalesReport],
    ['company B product report', companyBProductReport],
    ['company B metrics', companyBMetrics],
  ]) {
    assert.equal(result.response.status, 200, `${label} failed: ${JSON.stringify(result.body)}`);
  }
  assert.ok(
    Array.isArray(companyASalesReport.body.rows),
    'Company A sales report rows are missing'
  );
  assert.ok(
    Array.isArray(companyAStockBalanceReport.body.rows),
    'Company A stock balance report rows are missing'
  );
  assert.ok(
    Array.isArray(companyBSalesReport.body.rows),
    'Company B sales report rows are missing'
  );
  assert.ok(
    Array.isArray(companyBProductReport.body.rows),
    'Company B product report rows are missing'
  );
  assert.equal(
    companyASalesReport.body.rows.filter((sale) => replayTransactionIds.has(sale.transactionId))
      .length,
    20
  );
  const stockBalanceRows = companyAStockBalanceReport.body.rows.filter((row) =>
    replayTransactionIds.has(row.transactionId)
  );
  assert.equal(stockBalanceRows.length, 20);
  assert.equal(stockBalanceRows[0].customerName, 'Walk-in Customer');
  assert.equal(stockBalanceRows[0].quantity, 1);
  assert.equal(stockBalanceRows[0].saleUnit, 'piece');
  assert.equal(stockBalanceRows[0].stockUnitsSold, 1);
  assert.equal(typeof stockBalanceRows[0].stockHistoryStatus, 'string');
  assert.deepEqual(companyBSalesReport.body.rows, []);
  assert.deepEqual(companyBProductReport.body.rows, []);
  assert.equal(companyBMetrics.body.completedCount, 0);
  assert.equal(companyBMetrics.body.revenue, 0);
  const replayFinalStock = await authenticated(
    `/api/pos-store?store=inventory&ids=${replayProductId}`,
    companyA.cookie
  );
  assert.equal(replayFinalStock.body[0].currentQty, 10);

  const bundleCases = [
    { unit: 'pack', unitsPerSale: 6, stock: 12, price: 50, closing: 6 },
    { unit: 'carton', unitsPerSale: 12, stock: 12, price: 100, closing: 0 },
  ];
  const bundleProductIds = new Map();
  for (const bundle of bundleCases) {
    const bundleId = `${bundle.unit}-stock-${stamp}`;
    bundleProductIds.set(bundle.unit, bundleId);
    const bundleProduct = {
      ...product(`${bundle.unit} stock test`),
      id: bundleId,
      sku: `${bundle.unit.toUpperCase()}-${stamp}`,
      currentQty: bundle.stock,
      packQuantity: bundle.unitsPerSale,
      packUnit: bundle.unit,
      packPrice: bundle.price,
    };
    const bundleStock = await authenticated('/api/commands/stock-adjustment', companyA.cookie, {
      operationId: `bundle-stock-${bundle.unit}-${stamp}`,
      idempotencyKey: `bundle-stock:${bundle.unit}:${stamp}`,
      product: bundleProduct,
      quantityDelta: bundle.stock,
    });
    assert.equal(bundleStock.response.status, 200);
    const bundleSale = await authenticated('/api/commands/sale', companyA.cookie, {
      operationId: `bundle-sale-${bundle.unit}-${stamp}`,
      idempotencyKey: `bundle-sale:${bundle.unit}:${stamp}`,
      items: [
        {
          inventoryItemId: bundleId,
          quantity: 1,
          discount: 0,
          unitPrice: bundle.price,
          saleUnit: bundle.unit,
        },
      ],
      paymentMethod: 'cash',
      cashTendered: bundle.price,
      shiftId: activeShiftId,
    });
    assert.equal(bundleSale.response.status, 201);
    assert.equal(bundleSale.body.sale.items[0].unitsPerSale, bundle.unitsPerSale);
    assert.equal(bundleSale.body.sale.items[0].saleUnit, bundle.unit);
    const bundleBalance = await authenticated(
      `/api/pos-store?store=inventory&ids=${bundleId}`,
      companyA.cookie
    );
    assert.equal(bundleBalance.body[0].currentQty, bundle.closing);
  }
  const bundleStockReport = await authenticated(
    '/api/pos-store?store=sales&report=sales-stock-balance&limit=100',
    companyA.cookie
  );
  assert.equal(bundleStockReport.response.status, 200);
  for (const bundle of bundleCases) {
    const row = bundleStockReport.body.rows.find(
      (item) => item.inventoryItemId === bundleProductIds.get(bundle.unit)
    );
    assert.ok(row, `${bundle.unit} sale is missing from the stock balance report`);
    assert.equal(row.stockHistoryStatus, 'recorded');
    assert.equal(row.quantity, 1);
    assert.equal(row.unitsPerSale, bundle.unitsPerSale);
    assert.equal(row.stockUnitsSold, bundle.unitsPerSale);
    assert.equal(row.openingStockBeforeSale, bundle.stock);
    assert.equal(row.closingStockAfterSale, bundle.closing);
    assert.equal(row.openingStockForDay, 0);
    assert.equal(row.closingStockForDay, bundle.closing);
  }

  // A previous business day's closing movement must become today's opening
  // balance, even when the product has no movement at midnight.
  const carryProductId = `daily-carry-${stamp}`;
  const carryProduct = {
    ...product('Daily Carryover Product'),
    id: carryProductId,
    sku: `DAILY-CARRY-${stamp}`,
    currentQty: 10,
  };
  const carryStock = await authenticated('/api/commands/stock-adjustment', companyA.cookie, {
    operationId: `carry-stock-${stamp}`,
    idempotencyKey: `carry-stock:${stamp}`,
    product: carryProduct,
    quantityDelta: 10,
  });
  assert.equal(carryStock.response.status, 200);
  const carrySales = [];
  for (const day of ['yesterday', 'today']) {
    const sale = await authenticated('/api/commands/sale', companyA.cookie, {
      operationId: `carry-sale-${day}-${stamp}`,
      idempotencyKey: `carry-sale:${day}:${stamp}`,
      items: [
        {
          inventoryItemId: carryProductId,
          quantity: 1,
          discount: 0,
          unitPrice: 10,
          saleUnit: 'piece',
        },
      ],
      paymentMethod: 'cash',
      cashTendered: 10,
      shiftId: activeShiftId,
    });
    assert.equal(sale.response.status, 201);
    carrySales.push({ sale: sale.body.sale, movementId: sale.body.stockMovements?.[0]?.id });
  }
  const [year, month, day] = businessDate.split('-').map(Number);
  const yesterdayDate = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
  const priorDate = new Date(Date.UTC(year, month - 1, day - 2)).toISOString().slice(0, 10);
  const carryMovementDates = [
    [carryStock.body.stockMovement.id, `${priorDate}T08:00:00+01:00`],
    [carrySales[0].movementId, `${yesterdayDate}T12:00:00+01:00`],
    [carrySales[1].movementId, `${businessDate}T12:00:00+01:00`],
  ];
  for (const [movementId, timestamp] of carryMovementDates) {
    assert.equal(typeof movementId, 'string');
    await cleanupClient.query(
      `UPDATE pos_tenant_records
       SET data = jsonb_set(data, '{createdAt}', to_jsonb($3::text), true)
       WHERE tenant_id = $1 AND store_name = 'stockMovements' AND record_id = $2`,
      [companyA.tenant.id, movementId, new Date(timestamp).toISOString()]
    );
  }
  for (let index = 0; index < carrySales.length; index += 1) {
    const timestamp = new Date(
      `${index === 0 ? yesterdayDate : businessDate}T12:00:00+01:00`
    ).toISOString();
    await cleanupClient.query(
      `UPDATE pos_tenant_sales
       SET timestamp = $3::timestamptz,
           data = jsonb_set(data, '{timestamp}', to_jsonb($3::text), true)
       WHERE tenant_id = $1 AND id = $2`,
      [companyA.tenant.id, carrySales[index].sale.id, timestamp]
    );
  }
  const carryReport = await authenticated(
    `/api/pos-store?store=sales&report=sales-stock-balance&from=${yesterdayDate}&to=${businessDate}&limit=100`,
    companyA.cookie
  );
  assert.equal(carryReport.response.status, 200);
  const yesterdayCarryRow = carryReport.body.rows.find(
    (row) => row.saleId === carrySales[0].sale.id
  );
  const todayCarryRow = carryReport.body.rows.find((row) => row.saleId === carrySales[1].sale.id);
  assert.ok(yesterdayCarryRow, 'Yesterday carryover sale is missing from the stock report');
  assert.ok(todayCarryRow, 'Today carryover sale is missing from the stock report');
  assert.equal(yesterdayCarryRow.openingStockForDay, 10);
  assert.equal(yesterdayCarryRow.closingStockForDay, 9);
  assert.equal(todayCarryRow.openingStockForDay, yesterdayCarryRow.closingStockForDay);
  assert.equal(todayCarryRow.openingStockBeforeSale, 9);
  assert.equal(todayCarryRow.closingStockAfterSale, 8);
  assert.equal(todayCarryRow.closingStockForDay, 8);

  const creditSale = await authenticated('/api/commands/sale', companyA.cookie, {
    operationId: `credit-sale-${stamp}`,
    idempotencyKey: `credit-sale:${stamp}`,
    items: [
      {
        inventoryItemId: replayProductId,
        quantity: 1,
        discount: 0,
        unitPrice: 10,
        saleUnit: 'piece',
      },
    ],
    paymentMethod: 'credit',
    cashTendered: 0,
    shiftId: activeShiftId,
  });
  assert.equal(creditSale.response.status, 201);
  const malformedCreditPayment = await authenticated(
    '/api/commands/credit-payment',
    companyA.cookie,
    {
      operationId: `credit-payment-malformed-${stamp}`,
      saleId: creditSale.body.sale.id,
      amount: 0.001,
      method: 'cash',
    }
  );
  assert.equal(malformedCreditPayment.response.status, 400);
  const creditPaymentCommands = [6, 6].map((amount, index) => ({
    operationId: `credit-payment-${stamp}-${index}`,
    saleId: creditSale.body.sale.id,
    amount,
    method: 'cash',
  }));
  const creditPayments = await Promise.all(
    creditPaymentCommands.map((command) =>
      authenticated('/api/commands/credit-payment', companyA.cookie, command)
    )
  );
  assert.equal(creditPayments.filter((result) => result.response.status === 200).length, 1);
  assert.equal(creditPayments.filter((result) => result.response.status === 409).length, 1);
  const acceptedCreditPayment = creditPayments.find((result) => result.response.status === 200);
  assert.equal(acceptedCreditPayment.body.sale.amountDue, 4);

  // Ten concurrent stock-manager deltas serialize on the tenant/product row.
  const concurrentStockId = `concurrent-stock-${stamp}`;
  const concurrentProduct = {
    ...product('Concurrent Stock Product'),
    id: concurrentStockId,
    sku: `CONCURRENT-STOCK-${stamp}`,
    currentQty: 0,
  };
  const stockCreate = await authenticated('/api/commands/stock-adjustment', companyA.cookie, {
    operationId: `stock-product-${stamp}`,
    idempotencyKey: `stock-product:${stamp}`,
    product: concurrentProduct,
    quantityDelta: 0,
  });
  assert.equal(stockCreate.response.status, 200);
  const stockVersion = stockCreate.body.inventory.updatedAt;
  const metadataUpdate = await authenticated('/api/commands/stock-adjustment', companyA.cookie, {
    operationId: `stock-metadata-a-${stamp}`,
    idempotencyKey: `stock-metadata-a:${stamp}`,
    expectedUpdatedAt: stockVersion,
    product: { ...concurrentProduct, name: 'Authoritative Concurrent Stock Product' },
    quantityDelta: 0,
  });
  assert.equal(metadataUpdate.response.status, 200);
  const staleMetadataUpdate = await authenticated(
    '/api/commands/stock-adjustment',
    companyA.cookie,
    {
      operationId: `stock-metadata-b-${stamp}`,
      idempotencyKey: `stock-metadata-b:${stamp}`,
      expectedUpdatedAt: stockVersion,
      product: { ...concurrentProduct, name: 'Stale Product Name' },
      quantityDelta: 0,
    }
  );
  assert.equal(staleMetadataUpdate.response.status, 409);
  assert.equal(staleMetadataUpdate.body.code, 'STALE_INVENTORY_UPDATE');
  const stockAdds = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      authenticated('/api/commands/stock-management', companyA.cookie, {
        action: 'receive',
        productId: concurrentStockId,
        operationId: `stock-add-${stamp}-${index}`,
        quantity: 1,
        unitCost: 2,
        sellingPrice: 10,
        expiryDate: '2030-01-01',
      })
    )
  );
  assert.equal(
    stockAdds.every((result) => result.response.status === 200),
    true,
    `Concurrent stock results: ${JSON.stringify(
      stockAdds.map((result) => ({ status: result.response.status, body: result.body }))
    )}`
  );
  const concurrentFinalStock = await authenticated(
    `/api/pos-store?store=inventory&ids=${concurrentStockId}`,
    companyA.cookie
  );
  assert.equal(concurrentFinalStock.body[0].currentQty, 10);

  const directWrite = await authenticated(
    '/api/pos-store?store=inventory',
    companyA.cookie,
    product('Bypass attempt'),
    'PUT'
  );
  assert.equal(directWrite.response.status, 405);
  assert.equal(directWrite.body.code, 'COMMAND_ENDPOINT_REQUIRED');
  const logout = await authenticated('/api/auth/logout', cashierCookie, {}, 'POST');
  assert.equal(logout.response.status, 200);
  assert.match(logout.response.headers.get('set-cookie') ?? '', /tovapos_session=;/);
  const loggedOutSession = await authenticated('/api/auth/session', cashierCookie);
  assert.equal(loggedOutSession.response.status, 401);
  console.log(
    'Health, security, tenant isolation, email verification, password recovery, password change, logout revocation, cashier role enforcement, 20-sale replay, idempotency, and stock concurrency checks passed.'
  );
} finally {
  if (tenantIds.length) {
    await cleanupClient.query('DELETE FROM pos_tenants WHERE id = ANY($1::text[])', [tenantIds]);
  }
  await cleanupClient.end();
}

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { URL, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const practitioner = {
  slug: 'clinician',
  role: 'practitioner',
  page: /^My schedule/,
  read: '/clinician/availability',
};
const identities = {
  patient: { slug: 'web', role: 'patient', page: /^Book a visit/, read: '/slots' },
  clinician: practitioner,
  support: {
    slug: 'support',
    role: 'receptionist',
    page: /^Today.s queue/,
    read: '/support/day',
  },
  manager: {
    slug: 'support',
    role: 'admin',
    page: /^Today.s queue/,
    read: '/support/day',
  },
  peer: practitioner,
};
const callback = '/api/auth/oidc/callback';
const requireCheck = (value) => {
  if (!value) throw Error('Portal check failed');
};

export function selection(args) {
  const [mode, target, ...extra] = args;
  if (mode === 'smoke' && args.length === 1)
    return ['patient', 'clinician', 'support', 'manager'];
  if (mode === 'smoke' && target === '--with-peer' && !extra.length)
    return Object.keys(identities);
  if (
    mode === 'login' &&
    !extra.length &&
    (target === 'all' || Object.hasOwn(identities, target))
  )
    // Opening every portal for everyday use must not leave a privileged window open.
    return target === 'all' ? ['patient', 'clinician', 'support'] : [target];
  throw Error(
    'Usage: pnpm dev:login <patient|clinician|peer|support|manager|all> or pnpm dev:smoke [--with-peer]',
  );
}

// Each process reads only the operator-selected test identities. No user input
// becomes PowerShell code and the API's activation secret is never loaded.
export function loadCredential(portal) {
  requireCheck(Object.hasOwn(identities, portal) && process.platform === 'win32');
  const script =
    "$ErrorActionPreference='Stop'; $file=Join-Path $env:LOCALAPPDATA ('CareFlow\\dev-portal-tests\\'+$env:CAREFLOW_TEST_ROLE+'.dpapi'); $secure=ConvertTo-SecureString (Get-Content -LiteralPath $file -Raw); [System.Net.NetworkCredential]::new('', $secure).Password";
  const result = execFileSync(
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      env: {
        SystemRoot: process.env.SystemRoot,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        USERPROFILE: process.env.USERPROFILE,
        CAREFLOW_TEST_ROLE: portal,
        PSModulePath: join(
          process.env.SystemRoot,
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'Modules',
        ),
      },
    },
  );
  return JSON.parse(result);
}

export function targetOrigin(portal, account) {
  requireCheck(Object.hasOwn(identities, portal));
  requireCheck(/^https:\/\/careflow-dev-web\.[a-z0-9-]+\.ts\.net$/.test(account.origin));
  requireCheck(/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.auth0\.com\/$/.test(account.issuer));
  requireCheck(
    account.email === 'e2e-' + portal + '@example.invalid' &&
      account.password?.length >= 24 &&
      account.client,
  );
  return account.origin.replace(
    'careflow-dev-web.',
    'careflow-dev-' + identities[portal].slug + '.',
  );
}

export function verifyStart(url, account, origin) {
  const to = new URL(url);
  const q = to.searchParams;
  requireCheck(
    to.origin + '/' === account.issuer &&
      !to.username &&
      !to.password &&
      to.pathname === '/authorize' &&
      !to.hash,
  );
  for (const [k, v] of Object.entries({
    client_id: account.client,
    connection: 'CareFlow-Dev-E2E',
    redirect_uri: origin + callback,
    code_challenge_method: 'S256',
    response_type: 'code',
    scope: 'openid',
    prompt: 'login',
  }))
    requireCheck(q.getAll(k).length === 1 && q.get(k) === v);
  requireCheck(q.get('state')?.startsWith('e2e.') && q.get('nonce') && q.get('code_challenge'));
}

export function verifyMember(session, account, portal, clinic) {
  const ids = portal === 'patient' ? ['north', 'south'] : ['north'];
  requireCheck(
    ids.includes(clinic) &&
      !!account[clinic] &&
      session.id === account[clinic] &&
      session.role === identities[portal].role &&
      session.clinic === clinic &&
      JSON.stringify(session.workplaces) === JSON.stringify(ids),
  );
}

async function authorize(page, account, origin, url) {
  verifyStart(url, account, origin);
  const hosted = (u) => u.origin + '/' === account.issuer && u.pathname.startsWith('/u/login');
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(hosted, { waitUntil: 'domcontentloaded' });
  const check = () => requireCheck(hosted(new URL(page.url())));
  check();
  const email = page.getByRole('textbox', { name: 'Email address', exact: true });
  const password = page.locator('input[type="password"]');
  const submit = page.getByRole('button', { name: 'Continue', exact: true });
  await email.fill(account.email);
  if (!(await password.isVisible())) await submit.click();
  await password.waitFor();
  check();
  await password.fill(account.password);
  check();
  await submit.click();
  await page.waitForURL((u) => u.origin === origin && u.pathname !== callback);
}

// Exercise the same-origin browser path, including the portal gateway and its cookies.
async function request(page, origin, portal, path, { clinic, method = 'GET', data } = {}) {
  requireCheck(new URL(page.url()).origin === origin);
  return page.evaluate(
    async ({ origin, portal, path, clinic, method, data }) => {
      if (globalThis.location.origin !== origin) throw Error('Unexpected origin');
      const r = await globalThis.fetch('/api' + path, {
        method,
        redirect: 'error',
        mode: 'same-origin',
        headers: {
          'x-careflow-portal': portal,
          ...(clinic && { 'x-clinic': clinic }),
          ...(data && { 'content-type': 'application/json' }),
        },
        body: data ? JSON.stringify(data) : undefined,
      });
      return { status: r.status, body: r.ok && r.status !== 204 ? await r.json() : undefined };
    },
    { origin, portal, path, clinic, method, data },
  );
}
const button = (p, name) => p.getByRole('button', { name, exact: true });
async function session(page, origin, portal, clinic, status) {
  const response = await request(page, origin, portal, '/auth/session', { clinic });
  requireCheck(response.status === status);
  if (status === 200) return response.body;
}

export function verifyTeam(identity, id, result) {
  if (identity === 'support') return requireCheck(result.status === 403);
  requireCheck(identity === 'manager' && result.status === 200);
  const self = result.body.members.find((m) => m.id === id);
  requireCheck(self?.state === 'active' && self.role === 'admin' && self.protected === true);
  requireCheck(Array.isArray(result.body.changes));
}

const count = (value) => Number.isSafeInteger(value) && value >= 0;

// This POST executes a query. Do not open entries, mark them read or retry a denied call.
export async function checkInbox(identity, send) {
  requireCheck(Object.hasOwn(identities, identity));
  const support = identities[identity].slug === 'support';
  const clinician = identities[identity].slug === 'clinician';
  const board = support ? '/support/continuity' : '/continuity';
  const page = await send(board + '/board/search', {
    method: 'POST',
    clinic: 'north',
    data: { limit: 1 },
  });
  const legacy = page.status === 404;
  const result = legacy ? await send(board, { clinic: 'north' }) : page;
  requireCheck(result.status === 200 && result.body);
  const { items, visits, medicines, staff, focused, total, unread, overdue } = result.body;
  requireCheck(!focused && [items, visits, medicines, staff].every(Array.isArray));
  if (!legacy) {
    requireCheck([total, unread, overdue].every(count));
    requireCheck(items.length === Math.min(total, 1) && unread <= total && overdue <= total);
  }
  requireCheck(clinician || staff.length === 0);
  requireCheck(identity === 'patient' || medicines.length === 0);
  requireCheck(!support || visits.length === 0);
  for (const item of items) {
    requireCheck(item?.kind && item.state);
    if (support) requireCheck(item.kind === 'reception');
    if (identity === 'patient') requireCheck(item.kind !== 'task' && item.state !== 'draft');
    if (clinician) requireCheck(item.kind !== 'reception');
  }
  return legacy ? 'legacy' : 'paged';
}

export async function checkPractice(identity, send) {
  requireCheck(identity === 'manager' || identity === 'support');
  const result = await send('/support/practice', { clinic: 'north' });
  if (identity === 'support') return requireCheck(result.status === 403);
  requireCheck(result.status === 200 && result.body);
  const { services, reviews, report } = result.body;
  requireCheck(
    Array.isArray(services) &&
      Array.isArray(reviews) &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(report?.month),
  );
  requireCheck(
    ['slots', 'booked', 'attended', 'cancelled', 'collected', 'outstanding', 'refunded'].every(
      (name) => count(report[name]),
    ),
  );
}

// Chromium includes the Support title's CSS-generated period in its accessible name.
export const teamHeading = { level: 1, name: /^Team access(?: ?\.)?$/ };

async function checkTeam(page, origin, identity, id) {
  const staff = (clinic) => request(page, origin, 'support', '/support/staff', { clinic });
  verifyTeam(identity, id, await staff('north'));
  requireCheck((await staff('south')).status === 403);
  await page.getByRole('button', { name: /^Open support account/i }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const team = button(dialog, 'Team access');
  const practice = dialog.getByRole('link', { name: 'Practice management', exact: true });
  if (identity === 'support') {
    requireCheck((await team.count()) === 0 && (await practice.count()) === 0);
    await page.goto(origin + '/support?clinic=north&view=access');
    await page.getByRole('heading', { name: identities.support.page }).first().waitFor();
    return;
  }
  await practice.waitFor();
  await team.click();
  await page.getByRole('heading', teamHeading).waitFor();
  await page.getByRole('button', { name: /\(you\)/ }).click();
  await page.getByText('Another manager must change your access.').waitFor();
  await button(page, 'Roles').click();
  await page.getByRole('table').getByText('Manage team access').waitFor();
  await button(page, 'Changes').click();
  await page.getByRole('region', { name: 'Recent access changes' }).waitFor();
}

// No saved storage state, recordings, callback URLs or raw browser failures.
export async function runPortal(context, identity, account, smoke, step) {
  const origin = targetOrigin(identity, account);
  const portal = identity === 'patient' ? 'patient' : identities[identity].slug;
  const { page: heading, read } = identities[identity];
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  step('anonymous portal');
  await page.goto(origin + '/' + portal);
  await button(
    page,
    portal === 'patient' ? 'Continue with Google' : 'Continue with Auth0',
  ).waitFor();
  requireCheck(new URL(page.url()).origin === origin);
  step('Dev E2E configuration');
  const start = await request(page, origin, portal, '/auth/oidc/start?connection=dev-e2e', {
    method: 'POST',
  });
  requireCheck(start.status === 201);
  step('hosted sign-in');
  await authorize(page, account, origin, start.body.url);
  step('bound membership');
  const check = async (clinic) => {
    await page.getByRole('heading', { name: heading }).first().waitFor();
    verifyMember(await session(page, origin, portal, clinic, 200), account, identity, clinic);
  };
  await check('north');
  if (!smoke) return page;
  step('reload and business data');
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().split('?')[0] === origin + '/api' + read && r.request().method() === 'GET',
    ),
    page.reload(),
  ]);
  requireCheck(response.ok());
  await check('north');
  const send = (path, options) => request(page, origin, portal, path, options);
  step('inbox visibility');
  if ((await checkInbox(identity, send)) === 'legacy')
    console.warn(identity + ' inbox used the previous API. Paged search remains unverified.');
  if (portal === 'support') {
    step('practice access boundary');
    await checkPractice(identity, send);
  }
  step('clinic boundary');
  await session(page, origin, portal, 'south', 403);
  if (portal === 'patient') {
    for (const [from, to] of [
      ['North', 'South'],
      ['South', 'North'],
    ]) {
      await button(page, 'Switch clinic, currently ' + from + ' clinic').click();
      await button(page, 'Switch to ' + to + ' clinic').click();
      await button(page, 'Switch clinic, currently ' + to + ' clinic').waitFor();
      await page.reload();
      await check(to.toLowerCase());
    }
  } else {
    const denied = await request(page, origin, portal, '/auth/workspace', {
      method: 'POST',
      data: { from: account.north, clinic: 'south' },
    });
    requireCheck(denied.status === 403);
    await check('north');
  }
  if (portal === 'support') {
    step('team access boundary');
    await checkTeam(page, origin, identity, account.north);
  }
  step('sign out');
  await page.getByRole('button', { name: new RegExp('^Open ' + portal + ' account') }).click();
  await button(page, 'Sign out').click();
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
  await session(page, origin, portal, 'north', 401);
  return page;
}

async function main(args) {
  const roles = selection(args);
  if (process.env.CI || process.env.DEBUG || process.env.PWDEBUG || process.env.NODE_DEBUG) {
    console.error('Dev automation requires an interactive workstation without debug logging.');
    process.exitCode = 1;
    return;
  }
  const smoke = args[0] === 'smoke';
  const browser = await chromium.launch({ headless: smoke, chromiumSandbox: true });
  let failure = false;
  try {
    for (const portal of roles) {
      const context = await browser.newContext({
        locale: 'en-AU',
        timezoneId: 'Australia/Sydney',
        serviceWorkers: 'block',
        acceptDownloads: false,
      });
      let stage = 'encrypted Windows credential';
      try {
        await runPortal(context, portal, loadCredential(portal), smoke, (s) => {
          stage = s;
        });
        console.log(portal + (smoke ? ' smoke passed' : ' signed in'));
      } catch {
        failure = true;
        console.error(portal + ' stopped at ' + stage + '. See docs/runbooks/dev-portals.md.');
        if (!smoke) await context.close();
      } finally {
        if (smoke) await context.close();
      }
    }
    if (!smoke && browser.contexts().some((c) => c.pages().length)) {
      console.log('Close the portal windows to finish.');
      await Promise.all(
        browser
          .contexts()
          .flatMap((c) =>
            c.pages().map((p) => new Promise((resolve) => p.once('close', resolve))),
          ),
      );
    }
    if (failure) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error(
      'Use pnpm dev:login <patient|clinician|peer|support|manager|all> or pnpm dev:smoke [--with-peer] on Windows with Playwright Chromium.',
    );
    process.exitCode = 1;
  });
}

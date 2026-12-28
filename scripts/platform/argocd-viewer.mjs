import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { copy } from './clipboard.mjs';
import { kubectlEnvironment, run, sandboxContext, selectedContext } from './developer.mjs';

const file = '.local/argocd-viewer.dpapi';
const exec = (tool, args, input) =>
  execFileSync(tool, args, {
    input,
    windowsHide: true,
    stdio: 'pipe',
    encoding: 'utf8',
    timeout: 60000,
    // Windows PowerShell must load its own DPAPI cmdlets when launched from pwsh.
    env:
      tool === 'powershell.exe'
        ? { ...process.env, PSModulePath: undefined }
        : tool === 'kubectl'
          ? kubectlEnvironment()
          : process.env,
  }).trim();
const protect = (command, value) =>
  exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; $v=[Console]::In.ReadToEnd(); " + command,
    ],
    value,
  );

export function viewerPassword() {
  const value = protect(
    "(New-Object System.Net.NetworkCredential('',(ConvertTo-SecureString $v))).Password",
    readFileSync(file, 'utf8'),
  );
  if (!/^[a-zA-Z0-9_-]{32}$/.test(value)) throw Error();
  return value;
}

// Operator-only bootstrap. Passwords, hashes, private keys and signing material use pipes.
export function viewerData(value) {
  const result = exec(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      '--network',
      'none',
      '--read-only',
      '--cap-drop=ALL',
      'httpd:2.4-alpine@sha256:5f1037c652aeef1cba075073b478cccb3427c3926acf939f838f3eba33425b34',
      'htpasswd',
      '-niBC',
      '12',
      'viewer',
    ],
    value + '\n',
  );
  const hash = result.match(/^viewer:(\$2[aby]\$12\$[./A-Za-z0-9]{53})$/)?.[1];
  if (!hash) throw Error();
  return {
    'accounts.viewer.password': hash,
    'accounts.viewer.passwordMtime': new Date().toISOString(),
    'server.secretkey': randomBytes(32).toString('base64url'),
  };
}

export function serverTLS() {
  const pem = exec('C:\\Program Files\\Git\\usr\\bin\\openssl.exe', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-noenc',
    '-days',
    '365',
    '-subj',
    '/CN=argocd-server',
    '-addext',
    'subjectAltName=DNS:argocd-server,DNS:argocd-server.argocd.svc,DNS:localhost',
    '-keyout',
    '-',
  ]);
  const key = pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/)?.[0];
  const cert = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)?.[0];
  if (!key || !cert) throw Error();
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: { name: 'argocd-server-tls', labels: { 'app.kubernetes.io/part-of': 'argocd' } },
    type: 'kubernetes.io/tls',
    stringData: { 'tls.key': key + '\n', 'tls.crt': cert + '\n' },
  };
}

async function bootstrap(mode) {
  const context = await sandboxContext(run, selectedContext());
  const kube = (args, input) =>
    exec('kubectl', ['--context', context, '-n', 'argocd', ...args], input);
  if (mode === 'tls') {
    kube(['create', '-f', '-'], JSON.stringify(serverTLS()));
    return;
  }
  const secret = JSON.parse(kube(['get', 'secret/argocd-secret', '-o', 'json']));
  if (Object.keys(secret.data ?? {}).length || existsSync(file)) throw Error();
  const value = randomBytes(24).toString('base64url');
  const stringData = viewerData(value);
  const encrypted = protect(
    'ConvertFrom-SecureString (ConvertTo-SecureString $v -AsPlainText -Force)',
    value,
  );
  mkdirSync('.local', { recursive: true });
  writeFileSync(file, encrypted, { flag: 'wx' });
  if (viewerPassword() !== value) throw Error();
  // Compare-and-swap the empty Core Secret. Refuse a concurrent update.
  kube(['replace', '-f', '-'], JSON.stringify({ ...secret, stringData }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    if (process.env.CI || process.platform !== 'win32' || extra.length) throw Error();
    if (mode === 'copy') {
      copy(viewerPassword());
      console.log(
        'Copied the Dev Argo CD viewer password. Clear the clipboard after signing in.',
      );
    } else if (mode === 'seed' || mode === 'tls') {
      await bootstrap(mode);
      console.log('Initialized Argo CD ' + mode + '.');
    } else throw Error();
  } catch {
    console.error(
      'Argo CD viewer operation stopped. Check the Windows profile and dashboard runbook before retrying.',
    );
    process.exitCode = 1;
  }
}

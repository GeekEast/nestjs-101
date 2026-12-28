import { copy } from './clipboard.mjs';
import { pathToFileURL } from 'node:url';
import { run, sandboxContext, selectedContext } from './developer.mjs';

// Preview staff credentials are derived independently inside each disposable pod.
export async function copySupport([target, handle, ...extra], call, context, copy) {
  if (
    extra.length ||
    !/^pr-[1-9][0-9]{0,8}$/.test(target) ||
    !['admin', 'desk'].includes(handle)
  )
    throw Error('Expected a preview and support handle');
  const ctx = await sandboxContext(call, context);
  const value = await call('kubectl', [
    '--context',
    ctx,
    '--request-timeout=8s',
    '-n',
    'careflow-previews',
    'exec',
    'deployment/careflow-' + target,
    '-c',
    'api',
    '--',
    'node',
    '-r',
    '/preview/runtime.cjs',
    '-e',
    'process.stdout.write(process.env.' +
      (handle === 'desk' ? 'DESK_PASSWORD' : 'ADMIN_PASSWORD') +
      ')',
  ]);
  if (!/^[a-f0-9]{64}$/.test(value)) throw Error('Invalid preview response');
  copy(value);
}

// Explicit operator action only. Discovery, CI and the SPA never use this command.
export async function copyClinician([target, handle, ...extra], call, context, copy) {
  const preview = /^pr-([1-9][0-9]{0,8})$/.exec(target);
  if (extra.length || (!preview && target !== 'dev') || !['doctor', 'second'].includes(handle))
    throw Error('Expected dev or pr-N and a clinician handle');
  const ctx = await sandboxContext(call, context);
  const key = handle === 'doctor' ? 'DOCTOR_PASSWORD' : 'SECOND_PASSWORD';
  const args = ['--context', ctx, '--request-timeout=8s', '-n'];
  if (preview) {
    // Read only the effective credential in this preview. Never read the Dev Secret here.
    const value = await call('kubectl', [
      ...args,
      'careflow-previews',
      'exec',
      'deployment/careflow-pr-' + preview[1],
      '-c',
      'api',
      '--',
      'node',
      '-r',
      '/preview/runtime.cjs',
      '-e',
      'process.stdout.write(process.env.' + key + ')',
    ]);
    if (!(handle === 'doctor' ? /^[!-~]{12,128}$/ : /^[a-f0-9]{64}$/).test(value))
      throw Error('Invalid preview response');
    copy(value);
  } else {
    const encoded = await call('kubectl', [
      ...args,
      'careflow',
      'get',
      'secret/careflow-api-synced',
      '-o',
      'jsonpath={.data.' + key + '}',
    ]);
    const value = Buffer.from(encoded, 'base64').toString('utf8');
    if (!/^[!-~]{12,128}$/.test(value)) throw Error('Invalid Dev credential');
    copy(value);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const support = process.argv[2] === '--support';
  try {
    if (process.env.CI || process.platform !== 'win32') throw Error();
    if (support) {
      await copySupport(process.argv.slice(3), run, selectedContext(), copy);
      console.log(
        'Copied the preview support password. Paste only in its support portal and clear the clipboard.',
      );
    } else {
      await copyClinician(process.argv.slice(2), run, selectedContext(), copy);
      console.log(
        'Copied ' +
          process.argv[3] +
          ' password for ' +
          process.argv[2] +
          '. Paste only into its clinician portal and clear the clipboard.',
      );
    }
  } catch {
    console.error(
      support
        ? 'Use pnpm support:copy pr-N <desk|admin> on Windows. Check sandbox access and workload readiness.'
        : 'Use pnpm clinician:copy <dev|pr-N> <doctor|second> on Windows. Check sandbox access and workload readiness.',
    );
    process.exitCode = 1;
  }
}

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { run, sandboxContext, selectedContext } from './developer.mjs';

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

// Windows clipboard history and cross-device sync should skip this item.
// Pipe the value to the helper without placing it in argv, files or console output.
function copy(value) {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-Command',
      `
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $value=[Console]::In.ReadToEnd()
    $data=New-Object System.Windows.Forms.DataObject
    $data.SetText($value)
    $data.SetData('ExcludeClipboardContentFromMonitorProcessing',[System.IO.MemoryStream]::new([byte[]](0,0,0,0)))
    [System.Windows.Forms.Clipboard]::SetDataObject($data,$true,8,100)
    if ([System.Windows.Forms.Clipboard]::GetText() -cne $value) {exit 1}
  `,
    ],
    { input: value, stdio: 'pipe', windowsHide: true, timeout: 10000 },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.env.CI || process.platform !== 'win32') throw Error();
    await copyClinician(process.argv.slice(2), run, selectedContext(), copy);
    console.log(
      'Copied ' +
        process.argv[3] +
        ' password for ' +
        process.argv[2] +
        '. Paste only into its clinician portal and clear the clipboard.',
    );
  } catch {
    console.error(
      'Use pnpm clinician:copy <dev|pr-N> <doctor|second> on Windows. Check sandbox access and workload readiness.',
    );
    process.exitCode = 1;
  }
}

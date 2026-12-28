import { execFileSync } from 'node:child_process';

// Windows clipboard history and cross-device sync should skip this item.
// Pipe the value to the helper without placing it in argv, files or console output.
export function copy(value) {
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
    {
      input: value,
      stdio: 'pipe',
      windowsHide: true,
      timeout: 10000,
      env: { ...process.env, PSModulePath: undefined },
    },
  );
}

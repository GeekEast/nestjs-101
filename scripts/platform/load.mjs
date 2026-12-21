export async function load({ kube, read }, modes) {
  if (!modes.length) modes = ['smoke'];
  for (const mode of modes)
    if (!['smoke', 'load', 'stress', 'spike', 'soak'].includes(mode))
      throw new Error('Unknown k6 mode');
  kube(
    ['create', '-f', '-'],
    JSON.stringify({
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: 'load' },
      spec: {
        automountServiceAccountToken: false,
        restartPolicy: 'Never',
        activeDeadlineSeconds: 2400,
        containers: [
          {
            name: 'load',
            image:
              'grafana/k6:2.4.0@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276',
            command: ['sleep', '2400'],
            env: [
              {
                name: 'DOCTOR_PASSWORD',
                valueFrom: { secretKeyRef: { name: 'careflow-api', key: 'DOCTOR_PASSWORD' } },
              },
            ],
          },
        ],
      },
    }),
  );
  kube(['wait', '--for=condition=Ready', 'pod/load', '--timeout=120s']);
  for (const mode of new Set(modes))
    kube(
      [
        'exec',
        '-i',
        'load',
        '--',
        'k6',
        'run',
        '--env',
        'MODE=' + mode,
        '--no-usage-report',
        '--quiet',
        '-',
      ],
      read('infra/load/booking.js'),
    );
}

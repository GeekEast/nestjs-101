import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { until } from './drills.mjs';

export async function start(lab, cleanup) {
  const env = { ...lab.env, LAB_ADMIN: randomUUID() };
  const docker = (...args) => execFileSync('docker', args, { env, encoding: 'utf8' }).trim();
  const compose = (...args) =>
    docker(
      'compose',
      '-p',
      lab.name,
      '-f',
      'infra/observe/compose.yaml',
      '--profile',
      'observe',
      ...args,
    );
  cleanup.push(() => compose('down', '--volumes'));
  compose('up', '-d');
  const connect = (service) => {
    const id = compose('ps', '-q', service);
    docker('network', 'connect', 'kind', id);
    return (
      'http://' + docker('inspect', '-f', '{{.NetworkSettings.Networks.kind.IPAddress}}', id)
    );
  };
  const url = (service, port) => 'http://' + compose('port', service, String(port));
  lab.obs = {
    grafana: url('grafana', 3000),
    tempo: url('tempo', 3200),
    prom: url('prometheus', 9090),
  };
  console.log('Local dashboard ' + lab.obs.grafana + '/d/careflow');
  return {
    tracesURL: connect('tempo') + ':4318/v1/traces',
    metricsURL: connect('prometheus') + ':9090/api/v1/otlp/v1/metrics',
  };
}

export async function verify({ get, obs }, hold = false) {
  const call = async (url) =>
    globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(4000) });
  const records = get('logs', '-l', 'app=careflow-api', '--tail=150')
    .split('\n')
    .filter((s) => s.startsWith('{'))
    .map((s) => JSON.parse(s));
  const booking = records.find((r) => r.operation === '/appointments' && r.status === 201);
  if (!booking) throw new Error('Missing booking trace');
  await until(
    'Prometheus and Grafana received the dashboard data',
    async () => {
      const response = await call(
        obs.prom + '/api/v1/query?query=http_request_duration_seconds_count',
      );
      const dashboard = await call(obs.grafana + '/api/dashboards/uid/careflow');
      return dashboard.ok && (await response.json()).data.result.length > 0;
    },
    45,
  );
  await until(
    'Tempo correlated booking, SQL, relay and worker',
    async () => {
      const res = await call(obs.tempo + '/api/traces/' + booking.traceId);
      if (!res.ok) return false;
      const trace = await res.text();
      return ['http.request', 'appointment.commit', 'sqs.send', 'inbox.ack'].every((name) =>
        trace.includes(name),
      );
    },
    60,
  );
  if (hold) {
    console.log('Keeping the disposable dashboard available for ten minutes');
    await sleep(600000);
  }
}

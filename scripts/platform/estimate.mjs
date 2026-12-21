import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

// Sydney on-demand list prices, 2026-12-21 UTC. See docs/runbooks/sandbox.md
// for the AWS Price List filters. Arithmetic in micro-USD until display.
export function estimate(hours, nodes, natGB) {
  for (const [value, min, max] of [
    [hours, 1, 744],
    [nodes, 1, 8],
    [natGB, 0, 10000],
  ]) {
    if (!Number.isInteger(value) || value < min || value > max) throw Error('Invalid scenario');
  }
  const monthly = (rate) => Math.round((rate * hours) / 730);
  const lines = {
    'EKS standard': 100000 * hours,
    'Linux m7i-flex.large': 119700 * hours * nodes,
    'EKS Auto Mode': 14360 * hours * nodes,
    'Node gp3 (80 GB each)': monthly(96000 * 80 * nodes),
    'NAT gateway': 59000 * hours,
    'NAT data': 59000 * natGB,
    'Public IPv4': 5000 * hours,
    'PostgreSQL db.t4g.micro': 25000 * hours,
    'RDS storage (20 GB)': monthly(138000 * 20),
    'Managed secret': monthly(400000),
    'ECR and S3 (1 GB each)': monthly(100000 + 25000),
    'SQS (10k standard requests)': 4000,
  };
  return {
    hours,
    lines,
    total: Math.round(Object.values(lines).reduce((a, b) => a + b, 0) / 10000) / 100,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({
      options: {
        hours: { type: 'string' },
        nodes: { type: 'string', default: '2' },
        'nat-gb': { type: 'string', default: '1' },
      },
    });
    const nodes = Number(values.nodes),
      gb = Number(values['nat-gb']);
    const runs = (values.hours === undefined ? [2, 12] : [Number(values.hours)]).map((h) =>
      estimate(h, nodes, gb),
    );
    console.log('Sydney | USD before credits and tax | 2026-12-21 list prices');
    console.log(
      nodes +
        ' example nodes, ' +
        gb +
        ' GB NAT total per run. Auto Mode can select different nodes.',
    );
    const table = {};
    for (const { hours, lines, total } of runs) {
      const column = hours + ' hours';
      for (const [name, amount] of Object.entries(lines))
        (table[name] ??= {})[column] = (amount / 1e6).toFixed(5);
      (table['Modeled subtotal'] ??= {})[column] = total.toFixed(2);
    }
    console.table(table);
    console.log(
      'Excludes egress, cross-AZ, scans, backups, API extras and retained resources. See docs/runbooks/sandbox.md.',
    );
  } catch {
    console.error('Use whole numbers: --hours 1..744 --nodes 1..8 --nat-gb 0..10000');
    process.exitCode = 2;
  }
}

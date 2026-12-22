// Read only the synthetic "parity" plan from terraform test -json -verbose.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';

const environment = process.argv[2];
assert.ok(['dev', 'prod'].includes(environment));
const dev = environment === 'dev';
const zones = dev ? ['a', 'b'] : ['a', 'b', 'c'];
const exits = dev ? ['a'] : zones;
let resources;
let passed = false;
const diagnostics = [];
for await (const line of createInterface({ input: process.stdin })) {
  const event = JSON.parse(line);
  if (event.type === 'test_plan' && event['@testrun'] === 'parity')
    resources = event.test_plan.resource_changes.filter((r) => r.mode === 'managed');
  if (event.type === 'test_summary') passed = event.test_summary.status === 'pass';
  if (event.type === 'diagnostic') diagnostics.push(event['@message'], event.diagnostic.detail);
  if (event.type === 'test_summary') console.log(event['@message']);
}
if (!passed) console.error(diagnostics.join('\n'));
assert.ok(passed && resources, 'Expected a complete, successful Terraform mock test');

function instances(type, name, keys = [undefined]) {
  const matches = resources.filter((r) => r.type === type && r.name === name);
  assert.deepEqual(matches.map((r) => r.index).sort(), keys, type + '.' + name);
  return Object.fromEntries(matches.map((r) => [r.index, r.change.after]));
}
const single = (type, name = 'lab') => instances(type, name)[undefined];

const privateSubnets = instances('aws_subnet', 'private', zones);
const egress = instances('aws_subnet', 'egress', exits);
instances('aws_nat_gateway', 'lab', exits);
instances('aws_route_table', 'private', exits);
const s3 = single('aws_vpc_endpoint', 's3');
assert.equal(s3.vpc_endpoint_type, 'Gateway');
assert.equal(s3.service_name, 'com.amazonaws.ap-southeast-2.s3');
assert.deepEqual(
  s3.route_table_ids.toSorted(),
  exits.map((zone) => 'rtb-' + zone),
);
const associations = instances('aws_route_table_association', 'private', zones);
for (const zone of zones) {
  const exit = dev ? 'a' : zone;
  assert.equal(privateSubnets[zone].availability_zone, 'ap-southeast-2' + zone);
  assert.equal(egress[exit].availability_zone, 'ap-southeast-2' + exit);
  assert.equal(associations[zone].route_table_id, 'rtb-' + exit);
}

const db = single('aws_db_instance');
assert.equal(db.engine, 'postgres');
assert.equal(db.publicly_accessible, false);
assert.ok(db.storage_encrypted && db.manage_master_user_password);
assert.equal(db.instance_class, dev ? 'db.t4g.micro' : 'db.t4g.medium');
assert.equal(db.allocated_storage, dev ? 20 : 100);
assert.equal(db.multi_az, !dev);
assert.equal(db.backup_retention_period, dev ? 1 : 7);
assert.equal(db.deletion_protection, !dev);
assert.equal(db.skip_final_snapshot, dev);

const cluster = single('aws_eks_cluster');
assert.equal(cluster.version, '1.36');
assert.ok(cluster.compute_config[0].enabled && cluster.vpc_config[0].endpoint_private_access);
assert.deepEqual(cluster.compute_config[0].node_pools, ['system']);
assert.deepEqual(cluster.vpc_config[0].public_access_cidrs, ['192.0.2.5/32']);
const registry = single('aws_ecr_repository');
assert.equal(registry.image_tag_mutability, 'IMMUTABLE');
assert.ok(registry.image_scanning_configuration[0].scan_on_push);

const activity = single('aws_sqs_queue', 'activity');
const failed = single('aws_sqs_queue', 'failed');
assert.ok(failed.message_retention_seconds > activity.message_retention_seconds);
assert.ok(activity.sqs_managed_sse_enabled && failed.sqs_managed_sse_enabled);
const permissions = {
  relay: ['sqs:SendMessage'],
  worker: ['sqs:ReceiveMessage', 'sqs:DeleteMessage'],
};
const roles = Object.keys(permissions);
const identities = instances('aws_eks_pod_identity_association', 'queue', roles);
const policies = instances('aws_iam_role_policy', 'queue', roles);
for (const role of roles) {
  assert.equal(identities[role].service_account, 'careflow-' + role);
  assert.equal(identities[role].cluster_name, cluster.name);
  assert.deepEqual(JSON.parse(policies[role].policy).Statement, [
    { Effect: 'Allow', Action: permissions[role], Resource: activity.arn },
  ]);
}
console.log(environment, 'parity checks passed for', resources.length, 'planned resources.');

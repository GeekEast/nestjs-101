// Read-only checks for an approved sandbox. Never call from offline CI.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function inspect(account, vpc, aws) {
  if (!/^\d{12}$/.test(account) || !/^vpc-[0-9a-f]{8,17}$/.test(vpc))
    throw new Error('Pass the approved account and saved VPC ID');
  if (aws('sts', 'get-caller-identity').Account !== account) throw new Error('Wrong account');
  const filter = 'Name=vpc-id,Values=' + vpc;
  const hits = {
    cluster: aws('eks', 'list-clusters').clusters.filter((n) => n === 'careflow-sandbox')
      .length,
    databases: aws('rds', 'describe-db-instances').DBInstances.filter(
      (d) => d.DBInstanceIdentifier === 'careflow-sandbox',
    ).length,
    images: aws('ecr', 'describe-repositories').repositories.filter(
      (d) => d.repositoryName === 'careflow-sandbox',
    ).length,
    queues: (
      aws('sqs', 'list-queues', '--queue-name-prefix', 'careflow-sandbox-').QueueUrls ?? []
    ).length,
    networks: aws('ec2', 'describe-vpcs', '--filters', filter).Vpcs.length,
    endpoints: aws('ec2', 'describe-vpc-endpoints', '--filters', filter).VpcEndpoints.filter(
      (endpoint) => endpoint.State !== 'deleted',
    ).length,
    gateways: aws('ec2', 'describe-nat-gateways', '--filter', filter).NatGateways.filter(
      (g) => g.State !== 'deleted',
    ).length,
    nodes: aws(
      'ec2',
      'describe-instances',
      '--filters',
      filter,
      'Name=instance-state-name,Values=pending,running,stopping,stopped',
    ).Reservations.flatMap((r) => r.Instances).length,
    disks: aws(
      'ec2',
      'describe-volumes',
      '--filters',
      'Name=tag:eks:eks-cluster-name,Values=careflow-sandbox',
    ).Volumes.length,
    elasticIps: aws(
      'ec2',
      'describe-addresses',
      '--filters',
      'Name=tag:Project,Values=careflow',
    ).Addresses.length,
    interfaces: aws('ec2', 'describe-network-interfaces', '--filters', filter).NetworkInterfaces
      .length,
  };
  return hits;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const hits = inspect(process.argv[2], process.argv[3], (...args) =>
    JSON.parse(
      execFileSync(
        'aws',
        [...args, '--region', 'ap-southeast-2', '--output', 'json', '--no-cli-pager'],
        { encoding: 'utf8' },
      ),
    ),
  );
  console.table(hits);
  if (Object.values(hits).some(Boolean)) process.exitCode = 1;
}

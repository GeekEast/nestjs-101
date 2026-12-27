mock_provider "aws" {
  mock_data "aws_eks_cluster" {
    defaults = {
      vpc_config = [{
        cluster_security_group_id = "sg-00000000000000001"
        subnet_ids                = ["subnet-00000000000000001", "subnet-00000000000000002"]
        vpc_id                    = "vpc-00000000000000001"
      }]
    }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/careflow-sandbox-media" }
  }
  mock_resource "aws_security_group" {
    defaults = { id = "sg-00000000000000002" }
  }
}
variables { account_id = "123456789012" }

run "isolated_media" {
  command = apply
  assert {
    condition = (
      toset([for rule in aws_vpc_security_group_ingress_rule.transport : "${rule.ip_protocol}/${rule.from_port}"]) == toset(["tcp/7880", "tcp/7881", "udp/7882", "tcp/8443"]) &&
      length(aws_vpc_security_group_ingress_rule.transport) == 4 &&
      alltrue([for rule in aws_vpc_security_group_ingress_rule.transport :
        rule.security_group_id == output.platform.securityGroup &&
        rule.referenced_security_group_id == "sg-00000000000000001" &&
        rule.from_port == rule.to_port && rule.cidr_ipv4 == null && rule.cidr_ipv6 == null
      ])
    )
    error_message = "Allow only cluster-sourced signalling, ICE and TLS room management."
  }
  assert {
    condition     = aws_secretsmanager_secret.livekit.name == "/careflow/dev/livekit" && aws_secretsmanager_secret.livekit.recovery_window_in_days >= 7
    error_message = "Reserve a separate, recoverable Dev secret without putting credentials in state."
  }
  assert {
    condition     = aws_eks_access_entry.media.type == "EC2" && aws_eks_access_policy_association.node.policy_arn == "arn:aws:eks::aws:cluster-access-policy/AmazonEKSAutoNodePolicy" && toset(keys(aws_iam_role_policy_attachment.node)) == toset(["AmazonEKSWorkerNodeMinimalPolicy", "AmazonEC2ContainerRegistryPullOnly"])
    error_message = "Host network nodes may only assume the minimal Auto Mode node identity."
  }
  assert {
    condition     = output.platform.role == "careflow-sandbox-media" && length(output.platform.subnets) == 2 && output.platform.securityGroup == "sg-00000000000000002" && aws_vpc_security_group_ingress_rule.kubelet.referenced_security_group_id == "sg-00000000000000001" && aws_vpc_security_group_ingress_rule.kubelet.from_port == 10250 && aws_vpc_security_group_ingress_rule.kubelet.to_port == 10250
    error_message = "Bind to Dev subnets and allow cluster kubelet traffic only."
  }
  assert {
    condition     = alltrue([for rule in aws_vpc_security_group_ingress_rule.cluster : rule.referenced_security_group_id == output.platform.securityGroup && contains([443, 53], rule.from_port) && rule.from_port == rule.to_port])
    error_message = "Allow only API and DNS from the media group into the cluster."
  }
  assert {
    condition = (
      aws_vpc_security_group_egress_rule.https.security_group_id == output.platform.securityGroup &&
      aws_vpc_security_group_egress_rule.https.ip_protocol == "tcp" &&
      aws_vpc_security_group_egress_rule.https.from_port == 443 &&
      aws_vpc_security_group_egress_rule.https.to_port == 443 &&
      alltrue([for rule in aws_vpc_security_group_egress_rule.dns :
        rule.referenced_security_group_id == "sg-00000000000000001" &&
        rule.from_port == 53 && rule.to_port == 53
      ])
    )
    error_message = "Only the media group may originate HTTPS. Keep DNS restricted to the cluster group."
  }
}
run "reject_invalid_project" {
  command = plan
  variables { account_id = "other" }
  expect_failures = [var.account_id]
}

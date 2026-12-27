# Separate operator state. Never grant infrastructure creation to the release roles.
terraform {
  backend "s3" {
    key          = "media/terraform.tfstate"
    region       = "ap-southeast-2"
    encrypt      = true
    use_lockfile = true
  }
  required_version = ">= 1.11, < 2"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Use the independently verified Dev project."
  }
}
provider "aws" {
  region              = "ap-southeast-2"
  allowed_account_ids = [var.account_id]
}

data "aws_eks_cluster" "dev" {
  name = "careflow-sandbox"
}

locals {
  network    = data.aws_eks_cluster.dev.vpc_config[0]
  cluster_sg = local.network.cluster_security_group_id
}

resource "aws_iam_role" "media" {
  name = "careflow-sandbox-media"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "node" {
  for_each   = toset(["AmazonEKSWorkerNodeMinimalPolicy", "AmazonEC2ContainerRegistryPullOnly"])
  role       = aws_iam_role.media.name
  policy_arn = "arn:aws:iam::aws:policy/${each.key}"
}

resource "aws_eks_access_entry" "media" {
  cluster_name  = data.aws_eks_cluster.dev.name
  principal_arn = aws_iam_role.media.arn
  type          = "EC2"
}

resource "aws_eks_access_policy_association" "node" {
  cluster_name  = aws_eks_access_entry.media.cluster_name
  principal_arn = aws_eks_access_entry.media.principal_arn
  policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSAutoNodePolicy"
  access_scope { type = "cluster" }
}

resource "aws_security_group" "media" {
  name        = "careflow-sandbox-media"
  description = "Private Auto Mode media nodes"
  vpc_id      = local.network.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "kubelet" {
  description                  = "Cluster control plane to media kubelet"
  security_group_id            = aws_security_group.media.id
  referenced_security_group_id = local.cluster_sg
  ip_protocol                  = "tcp"
  from_port                    = 10250
  to_port                      = 10250
}

# The cluster group normally admits only itself. This node uses its own group.
resource "aws_vpc_security_group_ingress_rule" "cluster" {
  for_each = {
    api     = { protocol = "tcp", port = 443 }
    dns     = { protocol = "udp", port = 53 }
    dns_tcp = { protocol = "tcp", port = 53 }
  }
  description                  = "Media nodes to cluster ${each.key}"
  security_group_id            = local.cluster_sg
  referenced_security_group_id = aws_security_group.media.id
  ip_protocol                  = each.value.protocol
  from_port                    = each.value.port
  to_port                      = each.value.port
}

resource "aws_vpc_security_group_egress_rule" "dns" {
  for_each                     = toset(["udp", "tcp"])
  description                  = "Cluster DNS"
  security_group_id            = aws_security_group.media.id
  referenced_security_group_id = local.cluster_sg
  ip_protocol                  = each.key
  from_port                    = 53
  to_port                      = 53
}

# ADR 0038: private media nodes need outbound TLS for AWS APIs and image pulls.
#trivy:ignore:AVD-AWS-0104
resource "aws_vpc_security_group_egress_rule" "https" {
  description       = "Kubernetes API, AWS APIs and image registries through private routing or NAT"
  security_group_id = aws_security_group.media.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

# The operator's proxy pods share the cluster security group with other workloads.
# The tailnet grant controls external clients, not access within this group.
resource "aws_vpc_security_group_ingress_rule" "transport" {
  for_each = {
    management = { protocol = "tcp", port = 8443 }
    signal     = { protocol = "tcp", port = 7880 }
    ice_tcp    = { protocol = "tcp", port = 7881 }
    ice_udp    = { protocol = "udp", port = 7882 }
  }
  description                  = "Cluster to private media ${each.key}"
  security_group_id            = aws_security_group.media.id
  referenced_security_group_id = local.cluster_sg
  ip_protocol                  = each.value.protocol
  from_port                    = each.value.port
  to_port                      = each.value.port
}

# Operator-owned. No version in state and no read permission for the node or ESO.
resource "aws_secretsmanager_secret" "livekit" {
  name                    = "/careflow/dev/livekit"
  recovery_window_in_days = 7
  tags                    = { Environment = "dev", Application = "careflow" }
}

output "platform" {
  value = {
    role          = aws_iam_role.media.name
    subnets       = sort(tolist(local.network.subnet_ids))
    securityGroup = aws_security_group.media.id
  }
}

# Disposable single-region teaching environment. Never auto-apply this root.
variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Specify the exact disposable account ID."
  }
}

variable "region" {
  type    = string
  default = "ap-southeast-2"
  validation {
    condition     = var.region == "ap-southeast-2"
    error_message = "Review quotas and costs before changing the sandbox region."
  }
}

variable "admin_cidr" {
  description = "Your current IPv4 egress address with /32 for kubectl."
  type        = string
  validation {
    condition     = can(cidrnetmask(var.admin_cidr)) && endswith(var.admin_cidr, "/32")
    error_message = "Use a single IPv4 /32 for the Kubernetes endpoint."
  }
}

variable "github_subject" {
  description = "Exact GitHub OIDC sub for the trusted repository on main, including immutable IDs where enabled."
  type        = string
  validation {
    condition     = can(regex("^repo:[A-Za-z0-9_.@-]+/[A-Za-z0-9_.@-]+:ref:refs/heads/main$", var.github_subject))
    error_message = "Only an exact main branch subject is allowed."
  }
}

variable "github_provider_arn" {
  type        = string
  description = "Reuse the account's GitHub provider when one already exists."
  default     = null
}

data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "zone-type"
    values = ["availability-zone"]
  }
}
locals {
  name = "careflow-sandbox"
  azs  = { a = 0, b = 1 }
}

resource "aws_vpc" "lab" {
  cidr_block           = "10.47.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true
}
resource "aws_internet_gateway" "lab" {
  vpc_id = aws_vpc.lab.id
}
resource "aws_subnet" "egress" {
  vpc_id            = aws_vpc.lab.id
  availability_zone = data.aws_availability_zones.available.names[0]
  cidr_block        = "10.47.0.0/24"
}
resource "aws_subnet" "private" {
  for_each          = local.azs
  vpc_id            = aws_vpc.lab.id
  availability_zone = data.aws_availability_zones.available.names[each.value]
  cidr_block        = cidrsubnet(aws_vpc.lab.cidr_block, 4, each.value + 1)
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.lab.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.lab.id
  }
}
resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.egress.id
  route_table_id = aws_route_table.public.id
}
resource "aws_eip" "nat" {
  domain = "vpc"
}
resource "aws_nat_gateway" "lab" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.egress.id
  depends_on    = [aws_route_table_association.public]
}
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.lab.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.lab.id
  }
}
resource "aws_route_table_association" "private" {
  for_each       = aws_subnet.private
  subnet_id      = each.value.id
  route_table_id = aws_route_table.private.id
}

resource "aws_iam_role" "cluster" {
  name = "${local.name}-cluster"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "eks.amazonaws.com" }, Action = ["sts:AssumeRole", "sts:TagSession"] }]
  })
}
resource "aws_iam_role_policy_attachment" "cluster" {
  for_each   = toset(["AmazonEKSClusterPolicy", "AmazonEKSComputePolicy", "AmazonEKSNetworkingPolicy", "AmazonEKSBlockStoragePolicyV2", "AmazonEKSLoadBalancingPolicy"])
  role       = aws_iam_role.cluster.name
  policy_arn = "arn:aws:iam::aws:policy/${each.key}"
}
resource "aws_iam_role" "node" {
  name = "${local.name}-node"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}
resource "aws_iam_role_policy_attachment" "node" {
  for_each   = toset(["AmazonEKSWorkerNodeMinimalPolicy", "AmazonEC2ContainerRegistryPullOnly"])
  role       = aws_iam_role.node.name
  policy_arn = "arn:aws:iam::aws:policy/${each.key}"
}
# EKS provides envelope encryption by default for the pinned cluster version.
# A single operator /32 can reach the public control plane. No public app ingress.
# Both assumptions are checked by sandbox.tftest.hcl.
#trivy:ignore:AVD-AWS-0039
#trivy:ignore:AVD-AWS-0040
resource "aws_eks_cluster" "lab" {
  name                          = local.name
  version                       = "1.36"
  role_arn                      = aws_iam_role.cluster.arn
  bootstrap_self_managed_addons = false
  access_config {
    authentication_mode                         = "API"
    bootstrap_cluster_creator_admin_permissions = true
  }
  upgrade_policy {
    support_type = "STANDARD"
  }
  compute_config {
    enabled       = true
    node_pools    = ["general-purpose", "system"]
    node_role_arn = aws_iam_role.node.arn
  }
  kubernetes_network_config {
    elastic_load_balancing { enabled = true }
  }
  storage_config {
    block_storage { enabled = true }
  }
  vpc_config {
    subnet_ids              = values(aws_subnet.private)[*].id
    endpoint_private_access = true
    endpoint_public_access  = true
    public_access_cidrs     = [var.admin_cidr]
  }
  depends_on = [aws_iam_role_policy_attachment.cluster, aws_iam_role_policy_attachment.node, aws_route_table_association.private]
}

resource "aws_db_subnet_group" "lab" {
  name       = local.name
  subnet_ids = values(aws_subnet.private)[*].id
}
resource "aws_security_group" "db" {
  name   = "${local.name}-db"
  vpc_id = aws_vpc.lab.id
  ingress {
    protocol        = "tcp"
    from_port       = 5432
    to_port         = 5432
    security_groups = [aws_eks_cluster.lab.vpc_config[0].cluster_security_group_id]
  }
}
resource "aws_db_instance" "lab" {
  identifier                  = local.name
  db_name                     = "careflow"
  engine                      = "postgres"
  engine_version              = "16"
  instance_class              = "db.t4g.micro"
  multi_az                    = false
  allocated_storage           = 20
  storage_encrypted           = true
  username                    = "labowner"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.lab.name
  vpc_security_group_ids      = [aws_security_group.db.id]
  publicly_accessible         = false
  backup_retention_period     = 1
  skip_final_snapshot         = true
}

resource "aws_sqs_queue" "failed" {
  name                      = "${local.name}-failed"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}
resource "aws_sqs_queue" "activity" {
  name                       = "${local.name}-activity"
  message_retention_seconds  = 345600
  visibility_timeout_seconds = 60
  receive_wait_time_seconds  = 10
  sqs_managed_sse_enabled    = true
  redrive_policy             = jsonencode({ deadLetterTargetArn = aws_sqs_queue.failed.arn, maxReceiveCount = 5 })
}

locals {
  permissions = {
    relay  = ["sqs:SendMessage"]
    worker = ["sqs:ReceiveMessage", "sqs:DeleteMessage"]
  }
}
resource "aws_iam_role" "pod" {
  for_each = local.permissions
  name     = "${local.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow", Principal = { Service = "pods.eks.amazonaws.com" }, Action = ["sts:AssumeRole", "sts:TagSession"]
      Condition = { StringEquals = {
        "aws:RequestTag/kubernetes-namespace"       = "careflow"
        "aws:RequestTag/kubernetes-service-account" = "careflow-${each.key}"
        "aws:RequestTag/eks-cluster-name"           = local.name
      } }
    }]
  })
}
resource "aws_iam_role_policy" "queue" {
  for_each = local.permissions
  role     = aws_iam_role.pod[each.key].name
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = each.value, Resource = aws_sqs_queue.activity.arn }]
  })
}
resource "aws_eks_pod_identity_association" "queue" {
  for_each        = local.permissions
  cluster_name    = aws_eks_cluster.lab.name
  namespace       = "careflow"
  service_account = "careflow-${each.key}"
  role_arn        = aws_iam_role.pod[each.key].arn
}

resource "aws_ecr_repository" "lab" {
  name                 = local.name
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.github_provider_arn == null ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}
resource "aws_iam_role" "publisher" {
  name = "${local.name}-publisher"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow", Action = "sts:AssumeRoleWithWebIdentity",
      Principal = { Federated = var.github_provider_arn == null ? aws_iam_openid_connect_provider.github[0].arn : var.github_provider_arn }
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = var.github_subject
      } }
    }]
  })
}
resource "aws_iam_role_policy" "publish" {
  role = aws_iam_role.publisher.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:DescribeImages"], Resource = aws_ecr_repository.lab.arn }
    ]
  })
}
output "sandbox" {
  value = {
    cluster      = aws_eks_cluster.lab.name
    vpc_id       = aws_vpc.lab.id
    region       = var.region
    database     = aws_db_instance.lab.address
    owner_secret = aws_db_instance.lab.master_user_secret[0].secret_arn
    queue        = aws_sqs_queue.activity.url
    repository   = aws_ecr_repository.lab.repository_url
    publisher    = aws_iam_role.publisher.arn
  }
}

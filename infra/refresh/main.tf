# Operator-owned Dev signal path. No access to the clinical queues or Kubernetes API.
terraform {
  backend "s3" {
    key          = "dev-refresh/terraform.tfstate"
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
variable "github_prefix" {
  type = string
  validation {
    condition     = can(regex("^repo:GeekEast@[0-9]+/nestjs-101@[0-9]+$", var.github_prefix))
    error_message = "Use the immutable repository prefix."
  }
}
locals {
  region = "ap-southeast-2"
  name   = "careflow-dev-refresh"
  issuer = "token.actions.githubusercontent.com"
}
provider "aws" {
  region              = local.region
  allowed_account_ids = [var.account_id]
}
resource "aws_sqs_queue" "refresh" {
  name                       = local.name
  sqs_managed_sse_enabled    = true
  message_retention_seconds  = 300
  receive_wait_time_seconds  = 20
  visibility_timeout_seconds = 30
  tags                       = { Environment = "dev", Application = "careflow" }
}
resource "aws_iam_role" "sender" {
  name = "${local.name}-sender"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = "arn:aws:iam::${var.account_id}:oidc-provider/${local.issuer}" }
      Condition = { StringEquals = {
        "${local.issuer}:aud" = "sts.amazonaws.com"
        "${local.issuer}:sub" = "${var.github_prefix}:ref:refs/heads/main"
      } }
    }]
  })
}
resource "aws_iam_role" "receiver" {
  name = "${local.name}-receiver"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Condition = { StringEquals = {
        "aws:RequestTag/eks-cluster-name"           = "careflow-sandbox"
        "aws:RequestTag/kubernetes-namespace"       = local.name
        "aws:RequestTag/kubernetes-service-account" = local.name
      } }
    }]
  })
}
resource "aws_iam_role_policy" "signal" {
  for_each = {
    sender   = { role = aws_iam_role.sender.id, actions = ["sqs:SendMessage"] }
    receiver = { role = aws_iam_role.receiver.id, actions = ["sqs:ReceiveMessage", "sqs:DeleteMessage"] }
  }
  name = local.name
  role = each.value.role
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = each.value.actions, Resource = aws_sqs_queue.refresh.arn }]
  })
}
resource "aws_eks_pod_identity_association" "receiver" {
  cluster_name    = "careflow-sandbox"
  namespace       = local.name
  service_account = local.name
  role_arn        = aws_iam_role.receiver.arn
}
output "queue_url" { value = aws_sqs_queue.refresh.url }

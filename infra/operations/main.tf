# Separate operator authority. Only metadata and permissions belong in state.
terraform {
  backend "s3" {
    key          = "operations/terraform.tfstate"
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

locals {
  cluster = "careflow-sandbox"
  roles   = toset(["api", "relay", "worker", "migrate", "grafana", "temporal", "authorization", "devlake"])
}

resource "aws_secretsmanager_secret" "runtime" {
  for_each                = local.roles
  name                    = "/careflow/dev/${each.key}"
  recovery_window_in_days = 7
  tags                    = { Environment = "dev", Application = "careflow" }
}

resource "aws_iam_role" "reader" {
  name = "careflow-sandbox-external-secrets"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Condition = {
        StringEquals = {
          "aws:RequestTag/eks-cluster-name"           = local.cluster
          "aws:RequestTag/kubernetes-namespace"       = "external-secrets"
          "aws:RequestTag/kubernetes-service-account" = "careflow-reader"
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "read" {
  role = aws_iam_role.reader.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
      Resource = [for s in aws_secretsmanager_secret.runtime : s.arn]
    }]
  })
}

resource "aws_eks_pod_identity_association" "reader" {
  cluster_name    = local.cluster
  namespace       = "external-secrets"
  service_account = "careflow-reader"
  role_arn        = aws_iam_role.reader.arn
}

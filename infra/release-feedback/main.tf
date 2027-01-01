# Operator-owned boundary. The Dev workflow cannot edit its own trust.
terraform {
  backend "s3" {
    key          = "dev-release-feedback/terraform.tfstate"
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
    error_message = "Use the verified Dev project."
  }
}

variable "github_prefix" {
  type = string
  validation {
    condition     = can(regex("^repo:GeekEast@[0-9]+/nestjs-101@[0-9]+$", var.github_prefix))
    error_message = "Use the immutable subject prefix of this repository."
  }
}

locals {
  region    = "ap-southeast-2"
  project   = "careflow-dev-release"
  cluster   = "careflow-sandbox"
  observer  = "release-observer"
  issuer    = "token.actions.githubusercontent.com"
  portals   = toset(["patient", "clinician", "support"])
  names     = { for portal in local.portals : portal => "/careflow/dev/release/readiness/${portal}" }
  resources = [for key in sort(keys(local.names)) : "arn:aws:ssm:${local.region}:${var.account_id}:parameter${local.names[key]}"]
}

provider "aws" {
  region              = local.region
  allowed_account_ids = [var.account_id]
}

resource "aws_ssm_parameter" "readiness" {
  for_each = local.names
  name     = each.value
  type     = "String"
  tier     = "Standard"
  value    = "unverified"
  tags     = { Application = "careflow", Environment = "dev" }

  # Only the observer changes runtime evidence after bootstrap.
  lifecycle {
    ignore_changes = [value]
  }
}

resource "aws_iam_role" "reader" {
  name = "${local.project}-reader"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = "arn:aws:iam::${var.account_id}:oidc-provider/${local.issuer}" }
      Condition = { StringEquals = {
        "${local.issuer}:aud" = "sts.amazonaws.com"
        "${local.issuer}:ref" = "refs/heads/main"
        "${local.issuer}:sub" = "${var.github_prefix}:environment:dev-promotion"
      } }
    }]
  })
}

resource "aws_iam_role" "observer" {
  name = "${local.project}-observer"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Principal = { Service = "pods.eks.amazonaws.com" }
      Condition = { StringEquals = {
        "aws:RequestTag/eks-cluster-name"           = local.cluster
        "aws:RequestTag/kubernetes-namespace"       = local.project
        "aws:RequestTag/kubernetes-service-account" = local.observer
      } }
    }]
  })
}

resource "aws_iam_role_policy" "feedback" {
  for_each = {
    reader   = { role = aws_iam_role.reader.id, actions = ["ssm:GetParameter"] }
    observer = { role = aws_iam_role.observer.id, actions = ["ssm:GetParameter", "ssm:PutParameter"] }
  }
  name = local.project
  role = each.value.role
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = each.value.actions, Resource = local.resources }]
  })
  depends_on = [aws_ssm_parameter.readiness]
}

resource "aws_eks_pod_identity_association" "observer" {
  cluster_name    = local.cluster
  namespace       = local.project
  service_account = local.observer
  role_arn        = aws_iam_role.observer.arn
  depends_on      = [aws_iam_role_policy.feedback]
}

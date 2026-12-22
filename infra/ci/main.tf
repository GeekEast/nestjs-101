# Operator-owned trust for the existing Dev platform. Never run this root in CI.
terraform {
  backend "s3" {
    key          = "ci/terraform.tfstate"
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
    error_message = "Use the immutable repository subject prefix."
  }
}
provider "aws" {
  region              = "ap-southeast-2"
  allowed_account_ids = [var.account_id]
}

locals {
  region = "ap-southeast-2"
  bucket = "arn:aws:s3:::careflow-state-${var.account_id}-${local.region}"
  key    = "${local.bucket}/sandbox/terraform.tfstate"
  oidc   = "arn:aws:iam::${var.account_id}:oidc-provider/token.actions.githubusercontent.com"
  roles  = toset(["plan", "apply"])
  state_access = [
    { Effect = "Allow", Action = ["s3:ListBucket"], Resource = local.bucket },
    { Effect = "Allow", Action = ["s3:GetObject"], Resource = local.key },
    { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = "${local.key}.tflock" }
  ]
  read = [
    {
      Effect = "Allow"
      Action = [
        "ec2:DescribeAvailabilityZones", "ec2:DescribeAddresses", "ec2:DescribeAddressesAttribute",
        "ec2:DescribeInternetGateways", "ec2:DescribeNatGateways", "ec2:DescribeNetworkInterfaces",
        "ec2:DescribeRouteTables", "ec2:DescribeSecurityGroups", "ec2:DescribeSecurityGroupRules",
        "ec2:DescribeSubnets", "ec2:DescribeTags", "ec2:DescribeVpcAttribute", "ec2:DescribeVpcs",
        "ec2:DescribeNetworkAcls", "ec2:DescribeVpcBlockPublicAccessOptions",
        "ec2:DescribeVpcEndpoints", "ec2:DescribePrefixLists",
        "rds:DescribeDBInstances", "rds:DescribeDBSubnetGroups", "rds:ListTagsForResource",
        "ecr:DescribeRepositories", "ecr:ListTagsForResource",
        "eks:DescribeCluster", "eks:DescribePodIdentityAssociation", "eks:ListTagsForResource",
        "sqs:GetQueueAttributes", "sqs:GetQueueUrl", "sqs:ListQueueTags"
      ]
      Resource  = "*"
      Condition = { StringEquals = { "aws:RequestedRegion" = local.region } }
    },
    {
      Effect   = "Allow"
      Action   = ["iam:GetRole", "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:GetOpenIDConnectProvider", "iam:ListOpenIDConnectProviderTags"]
      Resource = [local.oidc, "arn:aws:iam::${var.account_id}:role/careflow-sandbox-*"]
    }
  ]
  update = [
    { Effect = "Allow", Action = ["s3:PutObject"], Resource = local.key },
    { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${local.bucket}/reviews/*/plan" },
    {
      Effect   = "Allow"
      Action   = ["eks:UpdateClusterConfig", "eks:UpdateClusterVersion", "eks:DescribeUpdate", "eks:TagResource", "eks:UntagResource"]
      Resource = "arn:aws:eks:${local.region}:${var.account_id}:cluster/careflow-sandbox"
    },
    {
      Effect   = "Allow"
      Action   = ["rds:ModifyDBInstance", "rds:AddTagsToResource", "rds:RemoveTagsFromResource"]
      Resource = "arn:aws:rds:${local.region}:${var.account_id}:db:careflow-sandbox"
    },
    {
      Effect   = "Allow"
      Action   = ["sqs:SetQueueAttributes", "sqs:TagQueue", "sqs:UntagQueue"]
      Resource = [for suffix in ["activity", "failed"] : "arn:aws:sqs:${local.region}:${var.account_id}:careflow-sandbox-${suffix}"]
    },
    {
      Effect   = "Allow"
      Action   = ["ecr:PutImageScanningConfiguration", "ecr:PutImageTagMutability", "ecr:TagResource", "ecr:UntagResource"]
      Resource = "arn:aws:ecr:${local.region}:${var.account_id}:repository/careflow-sandbox"
    }
  ]
}

resource "aws_iam_role" "ci" {
  for_each = local.roles
  name     = "careflow-dev-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.oidc }
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "${var.github_prefix}:environment:dev-${each.key}"
      } }
    }]
  })
}
resource "aws_iam_role_policy" "ci" {
  for_each = local.roles
  name     = "dev-${each.key}"
  role     = aws_iam_role.ci[each.key].name
  policy = each.key == "plan" ? jsonencode({
    Version   = "2012-10-17"
    Statement = concat(local.state_access, local.read, [{ Effect = "Allow", Action = ["s3:PutObject"], Resource = "${local.bucket}/reviews/*" }])
    }) : jsonencode({
    Version   = "2012-10-17"
    Statement = concat(local.state_access, local.read, local.update)
  })
}

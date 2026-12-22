# Separate operator authority. Manage a delegated child zone. Never manage the parent.
terraform {
  backend "s3" {
    key          = "preview-dns/terraform.tfstate"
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

variable "zone_name" {
  type = string
  validation {
    condition     = can(regex("^preview[.][a-z0-9-]+([.][a-z0-9-]+)+$", var.zone_name))
    error_message = "Use a dedicated preview subdomain without a trailing dot."
  }
}

variable "tailnet_ip" {
  type = string
  validation {
    condition     = can(cidrnetmask("${var.tailnet_ip}/32")) && try(cidrhost("${var.tailnet_ip}/10", 0) == "100.64.0.0", false)
    error_message = "Use the assigned private Tailscale IPv4 address."
  }
}

resource "aws_route53_zone" "preview" {
  name          = var.zone_name
  force_destroy = false
}

resource "aws_route53_record" "wildcard" {
  zone_id = aws_route53_zone.preview.zone_id
  name    = "*.${var.zone_name}"
  type    = "A"
  ttl     = 60
  records = [var.tailnet_ip]
}

resource "aws_iam_role" "issuer" {
  name = "careflow-sandbox-preview-dns"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Condition = {
        StringEquals = {
          "aws:RequestTag/eks-cluster-name"           = "careflow-sandbox"
          "aws:RequestTag/kubernetes-namespace"       = "cert-manager"
          "aws:RequestTag/kubernetes-service-account" = "cert-manager"
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "challenge" {
  role = aws_iam_role.issuer.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "route53:GetChange", Resource = "arn:aws:route53:::change/*" },
      { Effect = "Allow", Action = "route53:ListResourceRecordSets", Resource = aws_route53_zone.preview.arn },
      {
        Effect   = "Allow"
        Action   = "route53:ChangeResourceRecordSets"
        Resource = aws_route53_zone.preview.arn
        Condition = {
          "ForAllValues:StringEquals" = {
            "route53:ChangeResourceRecordSetsRecordTypes"           = ["TXT"]
            "route53:ChangeResourceRecordSetsNormalizedRecordNames" = ["_acme-challenge.${var.zone_name}"]
          }
        }
      }
    ]
  })
}

resource "aws_eks_pod_identity_association" "issuer" {
  cluster_name    = "careflow-sandbox"
  namespace       = "cert-manager"
  service_account = "cert-manager"
  role_arn        = aws_iam_role.issuer.arn
}

output "delegation" { value = aws_route53_zone.preview.name_servers }
output "zone_id" { value = aws_route53_zone.preview.zone_id }

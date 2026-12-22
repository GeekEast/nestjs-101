terraform {
  backend "s3" {
    region       = "ap-southeast-2"
    key          = "prod/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }

  required_version = ">= 1.11, < 2"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.prod_account_id]
  default_tags {
    tags = { Project = "careflow", Environment = "prod" }
  }
}

variable "prod_account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.prod_account_id))
    error_message = "Specify the independent production project ID."
  }
}

variable "region" {
  type    = string
  default = "ap-southeast-2"
  validation {
    condition     = var.region == "ap-southeast-2"
    error_message = "Review quotas and costs before changing the selected Region."
  }
}

variable "prod_admin_cidr" {
  description = "Your current IPv4 egress address with /32 for kubectl."
  type        = string
  validation {
    condition     = can(cidrnetmask(var.prod_admin_cidr)) && endswith(var.prod_admin_cidr, "/32")
    error_message = "Use a single IPv4 /32 for the Kubernetes endpoint."
  }
}

variable "prod_github_subject" {
  description = "Exact GitHub OIDC sub for the trusted repository on main, including immutable IDs where enabled."
  type        = string
  validation {
    condition     = can(regex("^repo:[A-Za-z0-9_.@-]+/[A-Za-z0-9_.@-]+:ref:refs/heads/main$", var.prod_github_subject))
    error_message = "Only an exact main branch subject is allowed."
  }
}

variable "prod_github_provider_arn" {
  type        = string
  description = "Reuse the account's GitHub provider when one already exists."
  default     = null
}

module "platform" {
  source              = "../../modules/platform"
  environment         = "prod"
  region              = var.region
  admin_cidr          = var.prod_admin_cidr
  github_subject      = var.prod_github_subject
  github_provider_arn = var.prod_github_provider_arn
}
output "prod" {
  value = merge(module.platform.deployment, { region = var.region })
}

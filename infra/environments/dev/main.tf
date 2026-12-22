terraform {
  backend "s3" {
    region       = "ap-southeast-2"
    key          = "sandbox/terraform.tfstate"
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
  allowed_account_ids = [var.account_id]
  default_tags {
    tags = { Project = "careflow", Environment = "sandbox" }
  }
}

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

module "platform" {
  source              = "../../modules/platform"
  environment         = "dev"
  region              = var.region
  admin_cidr          = var.admin_cidr
  github_subject      = var.github_subject
  github_provider_arn = var.github_provider_arn
}
output "sandbox" {
  value = merge(module.platform.deployment, { region = var.region })
}

# Keep the dependency graph in Terraform and the service choices shared.
variable "environment" {
  type = string
  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "Select a reviewed environment."
  }
}
variable "admin_cidr" { type = string }
variable "region" { type = string }
variable "github_subject" { type = string }
variable "github_provider_arn" { type = string }

locals {
  dev  = var.environment == "dev"
  name = local.dev ? "careflow-sandbox" : "careflow-prod"
  database = local.dev ? {
    instance_class = "db.t4g.micro"
    storage_gb     = 20
    multi_az       = false
    backup_days    = 1
    } : {
    instance_class = "db.t4g.medium"
    storage_gb     = 100
    multi_az       = true
    backup_days    = 7
  }
}

module "network" {
  source       = "../network"
  region       = var.region
  zone_count   = local.dev ? 2 : 3
  nat_per_zone = !local.dev
}

module "eks" {
  source          = "../eks"
  name            = local.name
  admin_cidr      = var.admin_cidr
  private_subnets = module.network.private_subnets
}

module "database" {
  source                    = "../database"
  name                      = local.name
  private_subnets           = module.network.private_subnets
  vpc_id                    = module.network.vpc_id
  cluster_security_group_id = module.eks.cluster_security_group_id
  size                      = local.database
  disposable                = local.dev
}

module "messaging" {
  source = "../messaging"
  name   = module.eks.cluster
}

module "registry" {
  source              = "../registry"
  name                = local.name
  github_subject      = var.github_subject
  github_provider_arn = var.github_provider_arn
}

output "deployment" {
  value = {
    cluster      = module.eks.cluster
    vpc_id       = module.network.vpc_id
    database     = module.database.address
    owner_secret = module.database.owner_secret
    queue        = module.messaging.queue
    repository   = module.registry.repository
    publisher    = module.registry.publisher
  }
}

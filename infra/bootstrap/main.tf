# One operator creates this root once, before the disposable compute stack.
terraform {
  required_version = ">= 1.11, < 2"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}
variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Specify the dedicated sandbox account."
  }
}
variable "budget_usd" {
  type = number
  validation {
    condition     = var.budget_usd >= 1 && var.budget_usd <= 100 && floor(var.budget_usd) == var.budget_usd
    error_message = "Supply an approved whole-dollar monthly lab budget from 1 to 100."
  }
}
variable "contact" {
  type      = string
  sensitive = true
  validation {
    condition     = can(regex("^[^ @]+@[^ @]+[.][^ @]+$", var.contact))
    error_message = "Supply a budget alert email."
  }
}
provider "aws" {
  region              = "ap-southeast-2"
  allowed_account_ids = [var.account_id]
  default_tags {
    tags = { Project = "careflow", Environment = "sandbox" }
  }
}
resource "aws_s3_bucket" "state" {
  bucket        = "careflow-state-${var.account_id}-ap-southeast-2"
  force_destroy = false
  lifecycle { prevent_destroy = true }
}
resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}
# The single-account lab uses explicit SSE-S3 and versioning. A dedicated
# customer key would add a separate billable lifecycle and recovery dependency.
#trivy:ignore:AVD-AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}
resource "aws_budgets_budget" "lab" {
  name         = "careflow-sandbox-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  dynamic "notification" {
    for_each = [50, 90]
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value
      threshold_type             = "PERCENTAGE"
      notification_type          = "ACTUAL"
      subscriber_email_addresses = [var.contact]
    }
  }
}
output "bucket" { value = aws_s3_bucket.state.bucket }

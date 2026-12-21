mock_provider "aws" {
  mock_data "aws_availability_zones" {
    override_during = plan
    defaults        = { names = ["ap-southeast-2a", "ap-southeast-2b", "ap-southeast-2c"] }
  }
}
variables {
  prod_account_id     = "987654321012"
  prod_admin_cidr     = "192.0.2.5/32"
  prod_github_subject = "repo:example/careflow:ref:refs/heads/main"
}
run "parity" {
  command = plan
  override_resource {
    target          = module.platform.module.network.aws_route_table.private["a"]
    override_during = plan
    values          = { id = "rtb-a" }
  }
  override_resource {
    target          = module.platform.module.network.aws_route_table.private["b"]
    override_during = plan
    values          = { id = "rtb-b" }
  }
  override_resource {
    target          = module.platform.module.network.aws_route_table.private["c"]
    override_during = plan
    values          = { id = "rtb-c" }
  }
  override_resource {
    target          = module.platform.module.messaging.aws_sqs_queue.activity
    override_during = plan
    values          = { arn = "arn:aws:sqs:ap-southeast-2:123456789012:activity" }
  }
  assert {
    condition     = output.prod.cluster == "careflow-prod" && output.prod.region == "ap-southeast-2"
    error_message = "Preserve the environment identity."
  }
}
run "reject_public_admin" {
  command = plan
  variables { prod_admin_cidr = "0.0.0.0/0" }
  expect_failures = [var.prod_admin_cidr]
}
run "reject_pr_trust" {
  command = plan
  variables { prod_github_subject = "repo:example/careflow:pull_request" }
  expect_failures = [var.prod_github_subject]
}
run "reject_bad_account" {
  command = plan
  variables { prod_account_id = "unknown" }
  expect_failures = [var.prod_account_id]
}
run "reject_other_region" {
  command = plan
  variables { region = "us-east-1" }
  expect_failures = [var.region]
}

mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["ap-southeast-2a", "ap-southeast-2b"] }
  }
}
variables {
  account_id     = "123456789012"
  admin_cidr     = "192.0.2.5/32"
  github_subject = "repo:example/careflow:ref:refs/heads/main"
}
run "sandbox" {
  command = plan
  assert {
    condition     = length(aws_subnet.private) == 2 && !aws_db_instance.lab.publicly_accessible && aws_db_instance.lab.storage_encrypted && aws_db_instance.lab.manage_master_user_password
    error_message = "Keep PostgreSQL private, encrypted and RDS managed."
  }
  assert {
    condition     = aws_eks_cluster.lab.compute_config[0].enabled && length(aws_eks_pod_identity_association.queue) == 2 && !contains(local.permissions.relay, "sqs:DeleteMessage") && !contains(local.permissions.worker, "sqs:SendMessage")
    error_message = "Split queue roles and use Auto Mode."
  }
  assert {
    condition     = aws_sqs_queue.failed.message_retention_seconds > aws_sqs_queue.activity.message_retention_seconds && aws_ecr_repository.lab.image_tag_mutability == "IMMUTABLE"
    error_message = "Retain failures and publish immutable releases."
  }
}
run "reject_public_admin" {
  command = plan
  variables { admin_cidr = "0.0.0.0/0" }
  expect_failures = [var.admin_cidr]
}
run "reject_pr_trust" {
  command = plan
  variables { github_subject = "repo:example/careflow:pull_request" }
  expect_failures = [var.github_subject]
}
run "reject_bad_account" {
  command = plan
  variables { account_id = "unknown" }
  expect_failures = [var.account_id]
}
run "reject_other_region" {
  command = plan
  variables { region = "us-east-1" }
  expect_failures = [var.region]
}
run "bounded_sandbox" {
  command = plan
  assert {
    condition     = aws_db_instance.lab.instance_class == "db.t4g.micro" && aws_db_instance.lab.allocated_storage == 20 && !aws_db_instance.lab.multi_az && aws_sqs_queue.activity.sqs_managed_sse_enabled && aws_sqs_queue.failed.sqs_managed_sse_enabled && aws_eks_cluster.lab.version == "1.36" && aws_eks_cluster.lab.vpc_config[0].public_access_cidrs == toset([var.admin_cidr])
    error_message = "Review the lab size, endpoint and queue encryption."
  }
  assert {
    condition     = local.permissions.relay == ["sqs:SendMessage"] && local.permissions.worker == ["sqs:ReceiveMessage", "sqs:DeleteMessage"]
    error_message = "No additional SQS grants."
  }
}

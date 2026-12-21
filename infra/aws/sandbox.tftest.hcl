mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["ap-southeast-2a", "ap-southeast-2b"] }
  }
}
variables {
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

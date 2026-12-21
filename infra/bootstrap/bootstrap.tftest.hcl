mock_provider "aws" {}
variables {
  account_id = "123456789012"
  budget_usd = 20
  contact    = "synthetic@example.invalid"
}
run "protected_state" {
  command = plan
  assert {
    condition     = aws_s3_bucket_public_access_block.state.block_public_policy && aws_s3_bucket_public_access_block.state.restrict_public_buckets && !aws_s3_bucket.state.force_destroy && aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled" && length(aws_budgets_budget.lab.notification) == 2
    error_message = "Keep versioned private state and both cost warnings."
  }
}
run "reject_large_budget" {
  command = plan
  variables { budget_usd = 1000 }
  expect_failures = [var.budget_usd]
}

mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/careflow-sandbox-external-secrets" }
  }
}
variables { account_id = "123456789012" }

run "scoped_reader" {
  command = apply
  assert {
    condition     = toset(keys(aws_secretsmanager_secret.runtime)) == toset(["api", "relay", "worker", "migrate", "grafana", "temporal", "authorization", "devlake"]) && alltrue([for k, s in aws_secretsmanager_secret.runtime : s.name == "/careflow/dev/${k}" && s.recovery_window_in_days >= 7])
    error_message = "Separate role credentials and keep a recovery window."
  }
  assert {
    condition     = jsondecode(aws_iam_role.reader.assume_role_policy).Statement[0].Condition.StringEquals["aws:RequestTag/kubernetes-namespace"] == aws_eks_pod_identity_association.reader.namespace && aws_eks_pod_identity_association.reader.service_account == "careflow-reader"
    error_message = "Scope trust to the dedicated controller."
  }
  assert {
    condition     = toset(jsondecode(aws_iam_role_policy.read.policy).Statement[0].Action) == toset(["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]) && toset(jsondecode(aws_iam_role_policy.read.policy).Statement[0].Resource) == toset([for s in aws_secretsmanager_secret.runtime : s.arn])
    error_message = "No discovery, write access or unrelated credentials."
  }
}
run "reject_wildcard" {
  command = plan
  variables { account_id = "*" }
  expect_failures = [var.account_id]
}

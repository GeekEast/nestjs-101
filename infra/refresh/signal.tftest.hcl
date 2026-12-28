mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/fixture" }
  }
  mock_resource "aws_sqs_queue" {
    defaults = { arn = "arn:aws:sqs:ap-southeast-2:123456789012:careflow-dev-refresh" }
  }
}
variables {
  account_id    = "123456789012"
  github_prefix = "repo:GeekEast@10/nestjs-101@12"
}
run "refresh_is_not_deployment_authority" {
  command = apply
  assert {
    condition     = jsondecode(aws_iam_role.sender.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "${var.github_prefix}:ref:refs/heads/main"
    error_message = "Unreviewed refs must not send refresh hints."
  }
  assert {
    condition     = aws_sqs_queue.refresh.sqs_managed_sse_enabled && aws_sqs_queue.refresh.message_retention_seconds == 300 && aws_sqs_queue.refresh.receive_wait_time_seconds == 20
    error_message = "Bound stale retries and use encrypted long polling."
  }
  assert {
    condition = alltrue([for key, actions in { sender = ["sqs:SendMessage"], receiver = ["sqs:ReceiveMessage", "sqs:DeleteMessage"] } :
      aws_iam_role_policy.signal[key].policy == jsonencode({
        Version   = "2012-10-17"
        Statement = [{ Effect = "Allow", Action = actions, Resource = aws_sqs_queue.refresh.arn }]
      })
    ])
    error_message = "Grant each side only the needed operations on the signal queue."
  }
  assert {
    condition     = aws_eks_pod_identity_association.receiver.namespace == "careflow-dev-refresh" && aws_eks_pod_identity_association.receiver.service_account == "careflow-dev-refresh" && aws_eks_pod_identity_association.receiver.cluster_name == "careflow-sandbox"
    error_message = "Only the dedicated Dev consumer may receive."
  }
}

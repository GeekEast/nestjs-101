mock_provider "aws" {}
variables {
  account_id    = "123456789012"
  github_prefix = "repo:GeekEast@10/nestjs-101@12"
}
run "separate_environment_trust" {
  command = plan
  assert {
    condition = alltrue([for role in ["plan", "apply"] : alltrue([
      for action in ["ec2:DescribeVpcEndpoints", "ec2:DescribePrefixLists"] :
      strcontains(aws_iam_role_policy.ci[role].policy, action)
    ]) && !strcontains(aws_iam_role_policy.ci[role].policy, "ec2:CreateVpcEndpoint")])
    error_message = "CI can refresh the S3 route but cannot provision endpoints."
  }
  assert {
    condition     = alltrue([for k in ["plan", "apply"] : jsondecode(aws_iam_role.ci[k].assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "${var.github_prefix}:environment:dev-${k}"])
    error_message = "Bind each role to a different protected environment."
  }
  assert {
    condition     = !strcontains(aws_iam_role_policy.ci["plan"].policy, "rds:ModifyDBInstance") && !strcontains(aws_iam_role_policy.ci["apply"].policy, "iam:PassRole") && !strcontains(aws_iam_role_policy.ci["apply"].policy, "iam:PutRolePolicy")
    error_message = "Keep write privileges out of planning and IAM administration out of CI."
  }
}
run "reject_wildcard" {
  command = plan
  variables { github_prefix = "repo:GeekEast/*" }
  expect_failures = [var.github_prefix]
}

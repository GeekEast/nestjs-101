mock_provider "aws" {}

variables {
  account_id    = "123456789012"
  github_prefix = "repo:GeekEast@10/nestjs-101@12"
}

run "bound_roles_and_deny_by_default" {
  command = plan

  assert {
    condition = length(aws_ssm_parameter.readiness) == 3 && alltrue([
      for p in ["patient", "clinician", "support"] :
      aws_ssm_parameter.readiness[p].name == "/careflow/dev/release/readiness/${p}" &&
      aws_ssm_parameter.readiness[p].value == "unverified" &&
      aws_ssm_parameter.readiness[p].tier == "Standard" && aws_ssm_parameter.readiness[p].type == "String"
    ])
    error_message = "Bootstrap must never grant permission to promote."
  }
  assert {
    condition = alltrue([for key, actions in { reader = ["ssm:GetParameter"], observer = ["ssm:GetParameter", "ssm:PutParameter"] } :
      aws_iam_role_policy.feedback[key].policy == jsonencode({
        Version = "2012-10-17"
        Statement = [{
          Effect   = "Allow", Action = actions
          Resource = [for portal in ["clinician", "patient", "support"] : "arn:aws:ssm:ap-southeast-2:123456789012:parameter/careflow/dev/release/readiness/${portal}"]
        }]
      })
    ])
    error_message = "No other operations, parameters, history or prefix scans."
  }
  assert {
    condition = aws_iam_role.reader.assume_role_policy == jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect    = "Allow"
        Action    = "sts:AssumeRoleWithWebIdentity"
        Principal = { Federated = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" }
        Condition = { StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:ref" = "refs/heads/main"
          "token.actions.githubusercontent.com:sub" = "${var.github_prefix}:environment:dev-promotion"
        } }
      }]
    })
    error_message = "Restrict the reader to the protected promotion environment."
  }
  assert {
    condition = aws_eks_pod_identity_association.observer.cluster_name == "careflow-sandbox" && aws_eks_pod_identity_association.observer.namespace == "careflow-dev-release" && aws_eks_pod_identity_association.observer.service_account == "release-observer" && aws_iam_role.observer.assume_role_policy == jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect = "Allow", Principal = { Service = "pods.eks.amazonaws.com" }
        Action = ["sts:AssumeRole", "sts:TagSession"]
        Condition = { StringEquals = {
          "aws:RequestTag/eks-cluster-name"           = "careflow-sandbox"
          "aws:RequestTag/kubernetes-namespace"       = "careflow-dev-release"
          "aws:RequestTag/kubernetes-service-account" = "release-observer"
        } }
      }]
    })
    error_message = "Only the exact observer can assume the writer role."
  }
}

run "no_mutable_repository_name" {
  command = plan
  variables {
    github_prefix = "repo:GeekEast/nestjs-101"
  }
  expect_failures = [var.github_prefix]
}

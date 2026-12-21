variable "name" { type = string }

resource "aws_sqs_queue" "failed" {
  name                      = "${var.name}-failed"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}
resource "aws_sqs_queue" "activity" {
  name                       = "${var.name}-activity"
  message_retention_seconds  = 345600
  visibility_timeout_seconds = 60
  receive_wait_time_seconds  = 10
  sqs_managed_sse_enabled    = true
  redrive_policy             = jsonencode({ deadLetterTargetArn = aws_sqs_queue.failed.arn, maxReceiveCount = 5 })
}

locals {
  permissions = {
    relay  = ["sqs:SendMessage"]
    worker = ["sqs:ReceiveMessage", "sqs:DeleteMessage"]
  }
}
resource "aws_iam_role" "pod" {
  for_each = local.permissions
  name     = "${var.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow", Principal = { Service = "pods.eks.amazonaws.com" }, Action = ["sts:AssumeRole", "sts:TagSession"]
      Condition = { StringEquals = {
        "aws:RequestTag/kubernetes-namespace"       = "careflow"
        "aws:RequestTag/kubernetes-service-account" = "careflow-${each.key}"
        "aws:RequestTag/eks-cluster-name"           = var.name
      } }
    }]
  })
}
resource "aws_iam_role_policy" "queue" {
  for_each = local.permissions
  role     = aws_iam_role.pod[each.key].name
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = each.value, Resource = aws_sqs_queue.activity.arn }]
  })
}
resource "aws_eks_pod_identity_association" "queue" {
  for_each        = local.permissions
  cluster_name    = var.name
  namespace       = "careflow"
  service_account = "careflow-${each.key}"
  role_arn        = aws_iam_role.pod[each.key].arn
}

output "queue" { value = aws_sqs_queue.activity.url }

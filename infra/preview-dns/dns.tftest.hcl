mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/preview-dns" }
  }
  mock_resource "aws_route53_zone" {
    defaults = { zone_id = "ZEXAMPLE", arn = "arn:aws:route53:::hostedzone/ZEXAMPLE" }
  }
}
variables {
  account_id = "123456789012"
  zone_name  = "preview.example.org"
  tailnet_ip = "100.100.12.2"
}
run "scoped_dns" {
  command = apply
  assert {
    condition     = aws_route53_record.wildcard.name == "*.preview.example.org" && !aws_route53_zone.preview.force_destroy
    error_message = "Manage only the delegated zone."
  }
  assert {
    condition     = jsondecode(aws_iam_role_policy.challenge.policy).Statement[2].Resource == aws_route53_zone.preview.arn && jsondecode(aws_iam_role_policy.challenge.policy).Statement[2].Condition["ForAllValues:StringEquals"]["route53:ChangeResourceRecordSetsRecordTypes"][0] == "TXT" && jsondecode(aws_iam_role_policy.challenge.policy).Statement[2].Condition["ForAllValues:StringEquals"]["route53:ChangeResourceRecordSetsNormalizedRecordNames"][0] == "_acme-challenge.preview.example.org"
    error_message = "The issuer may write only challenge TXT records."
  }
}
run "reject_public_origin" {
  command = plan
  variables { tailnet_ip = "203.0.113.7" }
  expect_failures = [var.tailnet_ip]
}
run "reject_parent_zone" {
  command = plan
  variables { zone_name = "example.org" }
  expect_failures = [var.zone_name]
}

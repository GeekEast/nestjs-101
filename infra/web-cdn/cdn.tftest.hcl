mock_provider "aws" {
  mock_resource "aws_s3_bucket" {
    defaults = { id = "careflow-prod-assets-example", arn = "arn:aws:s3:::careflow-prod-assets-example", bucket_regional_domain_name = "careflow-prod-assets-example.s3.ap-southeast-2.amazonaws.com" }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:distribution/EXAMPLE", domain_name = "dexample.cloudfront.net" }
  }
}
variables { prod_account_id = "123456789012" }
run "private_origin_public_assets" {
  command = apply
  assert {
    condition     = aws_s3_bucket_public_access_block.assets.block_public_policy && aws_s3_bucket_public_access_block.assets.restrict_public_buckets && !aws_s3_bucket.assets.force_destroy && aws_cloudfront_origin_access_control.assets.signing_behavior == "always"
    error_message = "Keep the origin private and retain rollback assets."
  }
  assert {
    condition     = jsondecode(aws_s3_bucket_policy.assets.policy).Statement[0].Condition.StringEquals["AWS:SourceArn"] == aws_cloudfront_distribution.assets.arn && join(",", jsondecode(aws_s3_bucket_policy.assets.policy).Statement[0].Resource) == "arn:aws:s3:::careflow-prod-assets-example/assets/*.js,arn:aws:s3:::careflow-prod-assets-example/assets/*.css"
    error_message = "Grant only this distribution the JS/CSS asset prefix."
  }
  assert {
    condition     = aws_cloudfront_cache_policy.assets.parameters_in_cache_key_and_forwarded_to_origin[0].cookies_config[0].cookie_behavior == "none" && aws_cloudfront_distribution.assets.default_cache_behavior[0].viewer_protocol_policy == "https-only" && length(aws_cloudfront_distribution.assets.default_cache_behavior[0].allowed_methods) == 2
    error_message = "Use only HTTPS GET/HEAD and never forward cookies."
  }
}

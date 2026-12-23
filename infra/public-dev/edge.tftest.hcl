mock_provider "aws" {
  mock_data "aws_eks_cluster" {
    defaults = {
      vpc_config                = [{ vpc_id = "vpc-12345678", cluster_security_group_id = "sg-12345678" }]
      kubernetes_network_config = [{ service_ipv4_cidr = "172.20.0.0/16" }]
    }
  }
  mock_data "aws_route_table" {
    defaults = { routes = [{ cidr_block = "0.0.0.0/0", gateway_id = "igw-12345678" }] }
  }
}
override_data {
  target = data.aws_subnet.first
  values = { availability_zone = "ap-southeast-2a" }
}
override_data {
  target = data.aws_subnet.workload_b
  values = { availability_zone = "ap-southeast-2b" }
}
variables {
  account_id = "123456789012"
  hostname   = "dev.example.org"
}
run "only_portal" {
  command = plan
  assert {
    condition = (
      aws_lb_listener.https.port == 443 && aws_lb_listener.https.protocol == "HTTPS" &&
      aws_lb_listener.https.default_action[0].type == "fixed-response" &&
      one(one(aws_lb_listener_rule.portal.condition).host_header).values == toset([var.hostname]) &&
      aws_acm_certificate.portal.domain_name == var.hostname && aws_acm_certificate.portal.validation_method == "DNS"
    )
    error_message = "Terminate HTTPS for exactly one reviewed hostname. Reject other hosts."
  }
  assert {
    condition = (
      !aws_subnet.second.map_public_ip_on_launch && output.cluster_dns == "172.20.0.10" &&
      aws_vpc_security_group_ingress_rule.https.from_port == 443 && aws_vpc_security_group_ingress_rule.https.to_port == 443 &&
      aws_vpc_security_group_egress_rule.proxy.referenced_security_group_id == "sg-12345678" &&
      aws_vpc_security_group_ingress_rule.proxy.security_group_id == "sg-12345678" &&
      aws_vpc_security_group_ingress_rule.proxy.from_port == 8181 && aws_vpc_security_group_ingress_rule.proxy.to_port == 8181 &&
      aws_lb_target_group.portal.port == 8181 && aws_lb_target_group.portal.target_type == "ip" &&
      aws_lb_target_group.portal.tags["eks:eks-cluster-name"] == "careflow-sandbox"
    )
    error_message = "Reach the portal proxy port only and keep the default services private."
  }
}
run "reject_wildcard" {
  command = plan
  variables { hostname = "*.example.org" }
  expect_failures = [var.hostname]
}
run "reject_same_zone" {
  command = plan
  override_data {
    target = data.aws_subnet.workload_b
    values = { availability_zone = "ap-southeast-2a" }
  }
  expect_failures = [aws_subnet.second]
}

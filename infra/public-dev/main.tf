# Operator-owned, independent of the Dev platform state and GitOps releases.
terraform {
  backend "s3" {
    key          = "public-dev/terraform.tfstate"
    region       = "ap-southeast-2"
    encrypt      = true
    use_lockfile = true
  }
  required_version = ">= 1.11, < 2"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Specify the independently verified Dev project."
  }
}

variable "hostname" {
  type = string
  validation {
    condition     = length(var.hostname) <= 253 && can(regex("^dev[.]([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$", var.hostname))
    error_message = "Use one lowercase dev hostname without a wildcard, port or trailing dot."
  }
}

provider "aws" {
  region              = "ap-southeast-2"
  allowed_account_ids = [var.account_id]
  default_tags {
    tags = { Project = "careflow", Environment = "sandbox", Component = "public-dev" }
  }
}

data "aws_eks_cluster" "dev" { name = "careflow-sandbox" }

locals {
  cluster = data.aws_eks_cluster.dev.vpc_config[0]
  name    = "careflow-dev-portal"
  port    = 8181
}

# The Dev network has one NAT subnet. Add an ALB subnet in the second
# workload AZ without changing NAT, assigning public IPs to pods or moving nodes.
data "aws_subnet" "first" {
  vpc_id     = local.cluster.vpc_id
  cidr_block = "10.47.0.0/24"
}
data "aws_subnet" "workload_b" {
  vpc_id     = local.cluster.vpc_id
  cidr_block = "10.47.32.0/20"
}
data "aws_route_table" "public" { subnet_id = data.aws_subnet.first.id }

resource "aws_subnet" "second" {
  vpc_id                  = local.cluster.vpc_id
  availability_zone       = data.aws_subnet.workload_b.availability_zone
  cidr_block              = "10.47.1.0/24"
  map_public_ip_on_launch = false
  lifecycle {
    precondition {
      condition     = data.aws_subnet.first.availability_zone != data.aws_subnet.workload_b.availability_zone && anytrue([for r in data.aws_route_table.public.routes : r.cidr_block == "0.0.0.0/0" && startswith(coalesce(r.gateway_id, "none"), "igw-")])
      error_message = "Recheck the Dev subnet layout and internet gateway before proceeding."
    }
  }
}

resource "aws_route_table_association" "second" {
  subnet_id      = aws_subnet.second.id
  route_table_id = data.aws_route_table.public.id
}

resource "aws_acm_certificate" "portal" {
  domain_name       = var.hostname
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

# Publish the ACM proof at the external DNS provider during the approved
# rollout. A pending certificate cannot activate a listener.
resource "aws_acm_certificate_validation" "portal" {
  certificate_arn = aws_acm_certificate.portal.arn
}

resource "aws_security_group" "alb" {
  name        = local.name
  vpc_id      = local.cluster.vpc_id
  description = "Only public HTTPS to the isolated portal proxy"
}

resource "aws_vpc_security_group_ingress_rule" "https" {
  security_group_id = aws_security_group.alb.id
  description       = "Public portal HTTPS"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_egress_rule" "proxy" {
  security_group_id            = aws_security_group.alb.id
  description                  = "Only portal targets and their health probes"
  referenced_security_group_id = local.cluster.cluster_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = local.port
  to_port                      = local.port
}

resource "aws_vpc_security_group_ingress_rule" "proxy" {
  security_group_id            = local.cluster.cluster_security_group_id
  description                  = "Only the portal ALB may reach the dedicated proxy port from outside the cluster"
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = local.port
  to_port                      = local.port
}

# ADR 0023. This single public ALB accepts HTTPS only and has no direct app targets.
#trivy:ignore:AVD-AWS-0053
resource "aws_lb" "portal" {
  name                       = local.name
  internal                   = false
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.alb.id]
  subnets                    = [data.aws_subnet.first.id, aws_subnet.second.id]
  drop_invalid_header_fields = true
  desync_mitigation_mode     = "strictest"
  xff_header_processing_mode = "append"
  depends_on                 = [aws_route_table_association.second]
}

resource "aws_lb_target_group" "portal" {
  name                 = local.name
  target_type          = "ip"
  port                 = local.port
  protocol             = "HTTP"
  vpc_id               = local.cluster.vpc_id
  deregistration_delay = 30
  health_check {
    path                = "/readyz"
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
  tags = { "eks:eks-cluster-name" = data.aws_eks_cluster.dev.name }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.portal.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.portal.certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      status_code  = "404"
    }
  }
}

resource "aws_lb_listener_rule" "portal" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 10
  condition {
    host_header { values = [var.hostname] }
  }
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.portal.arn
  }
}

output "target_group_arn" { value = aws_lb_target_group.portal.arn }
output "dns_target" { value = aws_lb.portal.dns_name }
output "hostname" { value = var.hostname }
output "cluster_dns" {
  value = cidrhost(data.aws_eks_cluster.dev.kubernetes_network_config[0].service_ipv4_cidr, 10)
}

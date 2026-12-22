variable "zone_count" { type = number }
variable "nat_per_zone" { type = bool }
variable "region" { type = string }

data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "zone-type"
    values = ["availability-zone"]
  }
}

locals {
  zones = { for i in range(var.zone_count) : ["a", "b", "c"][i] => i }
  exits = { for k, i in local.zones : k => i if var.nat_per_zone || k == "a" }
}

resource "aws_vpc" "lab" {
  cidr_block           = "10.47.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true
}
resource "aws_internet_gateway" "lab" {
  vpc_id = aws_vpc.lab.id
}
resource "aws_subnet" "egress" {
  for_each          = local.exits
  vpc_id            = aws_vpc.lab.id
  availability_zone = data.aws_availability_zones.available.names[each.value]
  cidr_block        = cidrsubnet(aws_vpc.lab.cidr_block, 8, each.value)
}

resource "aws_subnet" "private" {
  for_each          = local.zones
  vpc_id            = aws_vpc.lab.id
  availability_zone = data.aws_availability_zones.available.names[each.value]
  cidr_block        = cidrsubnet(aws_vpc.lab.cidr_block, 4, each.value + 1)
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.lab.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.lab.id
  }
}

resource "aws_route_table_association" "public" {
  for_each       = aws_subnet.egress
  subnet_id      = each.value.id
  route_table_id = aws_route_table.public.id
}
resource "aws_eip" "nat" {
  for_each = local.exits
  domain   = "vpc"
}
resource "aws_nat_gateway" "lab" {
  for_each      = local.exits
  allocation_id = aws_eip.nat[each.key].id
  subnet_id     = aws_subnet.egress[each.key].id
  depends_on    = [aws_route_table_association.public]
}
resource "aws_route_table" "private" {
  for_each = local.exits
  vpc_id   = aws_vpc.lab.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.lab[each.key].id
  }
}
resource "aws_route_table_association" "private" {
  for_each       = aws_subnet.private
  subnet_id      = each.value.id
  route_table_id = aws_route_table.private[var.nat_per_zone ? each.key : "a"].id
}

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.lab.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = values(aws_route_table.private)[*].id
}

output "private_subnets" {
  value      = values(aws_subnet.private)[*].id
  depends_on = [aws_route_table_association.private]
}

output "vpc_id" { value = aws_vpc.lab.id }

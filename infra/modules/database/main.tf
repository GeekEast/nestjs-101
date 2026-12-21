variable "name" { type = string }
variable "vpc_id" { type = string }
variable "private_subnets" { type = list(string) }
variable "cluster_security_group_id" { type = string }
variable "size" { type = object({ instance_class = string, storage_gb = number, multi_az = bool, backup_days = number }) }
variable "disposable" { type = bool }

resource "aws_db_subnet_group" "lab" {
  name       = var.name
  subnet_ids = var.private_subnets
}
resource "aws_security_group" "db" {
  name   = "${var.name}-db"
  vpc_id = var.vpc_id
  ingress {
    protocol        = "tcp"
    from_port       = 5432
    to_port         = 5432
    security_groups = [var.cluster_security_group_id]
  }
}
resource "aws_db_instance" "lab" {
  identifier                  = var.name
  db_name                     = "careflow"
  engine                      = "postgres"
  engine_version              = "16"
  instance_class              = var.size.instance_class
  multi_az                    = var.size.multi_az
  allocated_storage           = var.size.storage_gb
  storage_encrypted           = true
  username                    = "labowner"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.lab.name
  vpc_security_group_ids      = [aws_security_group.db.id]
  publicly_accessible         = false
  backup_retention_period     = var.size.backup_days
  skip_final_snapshot         = var.disposable
  deletion_protection         = !var.disposable
  final_snapshot_identifier   = var.disposable ? null : "${var.name}-final"
}

output "address" { value = aws_db_instance.lab.address }
output "owner_secret" { value = aws_db_instance.lab.master_user_secret[0].secret_arn }

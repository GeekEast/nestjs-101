# Preserve the pre-module sandbox addresses. Existing for_each keys stay intact.
moved {
  from = aws_vpc.lab
  to   = module.platform.module.network.aws_vpc.lab
}

moved {
  from = aws_internet_gateway.lab
  to   = module.platform.module.network.aws_internet_gateway.lab
}

moved {
  from = aws_subnet.egress
  to   = module.platform.module.network.aws_subnet.egress["a"]
}

moved {
  from = aws_subnet.private
  to   = module.platform.module.network.aws_subnet.private
}

moved {
  from = aws_route_table.public
  to   = module.platform.module.network.aws_route_table.public
}

moved {
  from = aws_route_table_association.public
  to   = module.platform.module.network.aws_route_table_association.public["a"]
}

moved {
  from = aws_eip.nat
  to   = module.platform.module.network.aws_eip.nat["a"]
}

moved {
  from = aws_nat_gateway.lab
  to   = module.platform.module.network.aws_nat_gateway.lab["a"]
}

moved {
  from = aws_route_table.private
  to   = module.platform.module.network.aws_route_table.private["a"]
}

moved {
  from = aws_route_table_association.private
  to   = module.platform.module.network.aws_route_table_association.private
}

moved {
  from = aws_iam_role.cluster
  to   = module.platform.module.eks.aws_iam_role.cluster
}

moved {
  from = aws_iam_role_policy_attachment.cluster
  to   = module.platform.module.eks.aws_iam_role_policy_attachment.cluster
}

moved {
  from = aws_iam_role.node
  to   = module.platform.module.eks.aws_iam_role.node
}

moved {
  from = aws_iam_role_policy_attachment.node
  to   = module.platform.module.eks.aws_iam_role_policy_attachment.node
}

moved {
  from = aws_eks_cluster.lab
  to   = module.platform.module.eks.aws_eks_cluster.lab
}

moved {
  from = aws_db_subnet_group.lab
  to   = module.platform.module.database.aws_db_subnet_group.lab
}

moved {
  from = aws_security_group.db
  to   = module.platform.module.database.aws_security_group.db
}

moved {
  from = aws_db_instance.lab
  to   = module.platform.module.database.aws_db_instance.lab
}

moved {
  from = aws_sqs_queue.failed
  to   = module.platform.module.messaging.aws_sqs_queue.failed
}

moved {
  from = aws_sqs_queue.activity
  to   = module.platform.module.messaging.aws_sqs_queue.activity
}

moved {
  from = aws_iam_role.pod
  to   = module.platform.module.messaging.aws_iam_role.pod
}

moved {
  from = aws_iam_role_policy.queue
  to   = module.platform.module.messaging.aws_iam_role_policy.queue
}

moved {
  from = aws_eks_pod_identity_association.queue
  to   = module.platform.module.messaging.aws_eks_pod_identity_association.queue
}

moved {
  from = aws_ecr_repository.lab
  to   = module.platform.module.registry.aws_ecr_repository.lab
}

moved {
  from = aws_iam_openid_connect_provider.github
  to   = module.platform.module.registry.aws_iam_openid_connect_provider.github
}

moved {
  from = aws_iam_role.publisher
  to   = module.platform.module.registry.aws_iam_role.publisher
}

moved {
  from = aws_iam_role_policy.publish
  to   = module.platform.module.registry.aws_iam_role_policy.publish
}

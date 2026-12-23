locals {
  container_name = "app"
  # Must match PORT in the Dockerfile. tests/infra.test.js checks.
  container_port = 8002
  data_dir       = "/app/data"
}

resource "aws_ecs_cluster" "main" {
  name = var.project_name

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/ecs/${var.project_name}"
  retention_in_days = var.log_retention_days
}

# --- IAM ---

data "aws_caller_identity" "current" {}

# Made by bootstrap/. The deploy role can only make roles that carry it.
locals {
  role_boundary_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/${var.project_name}-role-boundary"
}

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# Used by ECS to pull the image, write logs, and read the Notify API key, and
# who has the built-in agent.
resource "aws_iam_role" "execution" {
  name                 = "${var.project_name}-execution"
  assume_role_policy   = data.aws_iam_policy_document.ecs_tasks_assume.json
  permissions_boundary = local.role_boundary_arn
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

# The GOV.UK Notify API key, which ECS reads from Parameter Store and gives
# the server as a secret. Terraform only names it: its value is never in
# Terraform or its state. It's encrypted with the account's default key for
# Parameter Store, which ECS may use without a permission of its own: only a
# key the account made would need kms:Decrypt.
locals {
  notify             = var.notify_template_id != null
  notify_api_key_arn = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${var.notify_api_key_parameter}"
}

# The agent built in to the Build page, Claude on Amazon Bedrock, if it's
# switched on, for the designers whose addresses are in Parameter Store.
# They're given to the server as the Notify API key is, so they're never in
# Terraform, its state, or this repository, which is public.
#
# With it switched off, nothing here changes the task, or either role.
locals {
  # The model's own name, not an inference profile's, so Bedrock answers in
  # this Region or not at all. bootstrap/ allows only this one.
  agent_model         = "anthropic.claude-sonnet-5-5"
  agent_model_arn     = "arn:aws:bedrock:${var.region}::foundation-model/${local.agent_model}"
  agent_designers_arn = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${var.agent_designers_parameter}"
}

data "aws_iam_policy_document" "execution" {
  statement {
    actions   = ["ssm:GetParameters"]
    resources = [local.notify_api_key_arn]
  }

  dynamic "statement" {
    for_each = var.built_in_agent ? [local.agent_designers_arn] : []

    content {
      actions   = ["ssm:GetParameters"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "execution" {
  name   = "notify-api-key"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution.json
}

# Used by the running server: its EFS volume, ECS Exec, and the built-in
# agent's model.
resource "aws_iam_role" "task" {
  name                 = "${var.project_name}-task"
  assume_role_policy   = data.aws_iam_policy_document.ecs_tasks_assume.json
  permissions_boundary = local.role_boundary_arn
}

data "aws_iam_policy_document" "task" {
  statement {
    actions = [
      "elasticfilesystem:ClientMount",
      "elasticfilesystem:ClientWrite",
    ]
    resources = [aws_efs_file_system.data.arn]

    condition {
      test     = "StringEquals"
      variable = "elasticfilesystem:AccessPointArn"
      values   = [aws_efs_access_point.data.arn]
    }
  }

  statement {
    actions = [
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
    ]
    resources = ["*"]
  }

  dynamic "statement" {
    for_each = var.built_in_agent ? [local.agent_model_arn] : []

    content {
      actions   = ["bedrock:InvokeModel"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "task" {
  name   = "task"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task.json
}

# --- Task definition and service ---

resource "aws_ecs_task_definition" "app" {
  family                   = var.project_name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.task_cpu
  memory                   = var.task_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  volume {
    name = "data"

    efs_volume_configuration {
      file_system_id     = aws_efs_file_system.data.id
      transit_encryption = "ENABLED"

      authorization_config {
        access_point_id = aws_efs_access_point.data.id
        iam             = "ENABLED"
      }
    }
  }

  container_definitions = jsonencode([{
    name      = local.container_name
    image     = "${aws_ecr_repository.app.repository_url}:${var.image_tag}"
    essential = true

    portMappings = [{
      containerPort = local.container_port
      protocol      = "tcp"
    }]

    environment = concat(
      [
        { name = "ORIGIN", value = "https://${var.domain_name}" },
        { name = "ALLOWED_EMAIL_DOMAINS", value = var.allowed_email_domains },
        { name = "ADMINS", value = join(",", var.admins) },
      ],
      local.notify ? [{ name = "NOTIFY_TEMPLATE_ID", value = var.notify_template_id }] : [],
      var.built_in_agent ? [{ name = "AGENT_MODEL", value = local.agent_model }] : [],
    )

    # Until there's a template, there's no key to give it: signing in says
    # it isn't available yet. ECS can't start the server if a parameter named
    # here isn't there, so the agent's is named only with it switched on.
    secrets = concat(
      local.notify ? [{ name = "NOTIFY_API_KEY", valueFrom = local.notify_api_key_arn }] : [],
      var.built_in_agent ? [{ name = "AGENT_DESIGNERS", valueFrom = local.agent_designers_arn }] : [],
    )

    mountPoints = [{
      sourceVolume  = "data"
      containerPath = local.data_dir
      readOnly      = false
    }]

    # An init process as PID 1 passes SIGTERM on to npm, and npm to the
    # server, which stops cleanly within ten seconds.
    linuxParameters = {
      initProcessEnabled = true
    }
    stopTimeout = 15

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "app"
      }
    }
  }])

  lifecycle {
    precondition {
      condition     = var.image_tag != null
      error_message = "image_tag must be set. Deploy with the Deploy workflow, which runs infra/deploy.sh."
    }
  }
}

resource "aws_ecs_service" "app" {
  name            = var.project_name
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app.arn
  launch_type     = "FARGATE"
  desired_count   = 1

  # One server writes the store at a time, so the old task stops before the
  # new one starts. Each deploy is a short outage.
  deployment_minimum_healthy_percent = 0
  deployment_maximum_percent         = 100

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # For `npm run token`, inside the running task. See AGENTS.md.
  enable_execute_command = true

  wait_for_steady_state = true

  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.app.arn
    container_name   = local.container_name
    container_port   = local.container_port
  }

  # The roles' policies too, so a task never starts before it may read what
  # it's given.
  depends_on = [
    aws_lb_listener_rule.app,
    aws_efs_mount_target.data,
    aws_iam_role_policy.execution,
    aws_iam_role_policy.task,
  ]
}

# IAM role assumed by the GitHub Actions deploy workflow via OIDC. Only
# workflows running on the main branch of the repository can assume it.
#
# Its permissions are limited to the services the app's Terraform uses, in
# var.region. Any role it creates or edits must carry the permissions boundary
# below, which caps that role at what the running app needs, so the deploy role
# cannot be used to create a more powerful role.

# The repository's OIDC subject uses GitHub's immutable form, with the owner's
# and repository's numeric ids, so a renamed or recreated repository can't
# take over the role. Read it with:
#   gh api repos/alphagov/govuk-mobile-prototype-system/actions/oidc/customization/sub
variable "github_subject_prefix" {
  type    = string
  default = "repo:alphagov@596977/govuk-mobile-prototype-system@1479656906"
}

variable "hosted_zone_name" {
  type    = string
  default = "sandbox.training.once.service.gov.uk"
}

locals {
  account_id    = data.aws_caller_identity.current.account_id
  app_roles_arn = "arn:aws:iam::${local.account_id}:role/${var.project_name}-*"
  region_scoped = {
    test     = "StringEquals"
    variable = "aws:RequestedRegion"
    values   = [var.region]
  }
}

data "aws_route53_zone" "main" {
  name         = var.hosted_zone_name
  private_zone = false
}

# The GitHub OIDC provider is shared by everything in the account, so it is
# referenced rather than managed here.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

data "aws_iam_policy_document" "github_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${var.github_subject_prefix}:ref:refs/heads/main"]
    }
  }
}

# Deliberately named outside the "${var.project_name}-*" prefix so the deploy
# role cannot modify itself.
resource "aws_iam_role" "github_deploy" {
  name                 = "github-deploy-${var.project_name}"
  assume_role_policy   = data.aws_iam_policy_document.github_assume.json
  max_session_duration = 3600
}

# --- Permissions boundary for roles the deploy role manages ---
# The most the app's own roles (ECS task and execution roles) can ever do.

data "aws_iam_policy_document" "app_role_boundary" {
  statement {
    sid       = "PullImage"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid = "PullAppImage"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:GetDownloadUrlForLayer",
      "ecr:BatchGetImage",
    ]
    resources = ["arn:aws:ecr:${var.region}:${local.account_id}:repository/${var.project_name}"]
  }

  statement {
    sid       = "WriteAppLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:aws:logs:${var.region}:${local.account_id}:log-group:/ecs/${var.project_name}:*"]
  }

  # ECS Exec, to run `npm run token` inside the running task.
  statement {
    sid = "ExecIntoTask"
    actions = [
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
    ]
    resources = ["*"]
  }

  # The nightly backup schedule starts a task.
  statement {
    sid       = "RunBackupTask"
    actions   = ["ecs:RunTask"]
    resources = ["arn:aws:ecs:${var.region}:${local.account_id}:task-definition/${var.project_name}:*"]
  }

  statement {
    sid       = "PassAppRolesToEcs"
    actions   = ["iam:PassRole"]
    resources = [local.app_roles_arn]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }

  # The GOV.UK Notify API key, which ECS gives the server as a secret. It's
  # made by hand, so nothing here or in infra/ ever has its value. Its name
  # must be infra/'s var.notify_api_key_parameter: tests/infra.test.js checks.
  statement {
    sid       = "ReadNotifyApiKey"
    actions   = ["ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.region}:${local.account_id}:parameter/${var.project_name}/notify-api-key"]
  }

  statement {
    sid = "MountEfs"
    actions = [
      "elasticfilesystem:ClientMount",
      "elasticfilesystem:ClientWrite",
    ]
    resources = ["arn:aws:elasticfilesystem:${var.region}:${local.account_id}:file-system/*"]
  }
}

resource "aws_iam_policy" "app_role_boundary" {
  name        = "${var.project_name}-role-boundary"
  description = "Permissions boundary for ${var.project_name} app roles"
  policy      = data.aws_iam_policy_document.app_role_boundary.json
}

# --- Deploy role permissions ---

data "aws_iam_policy_document" "github_deploy" {
  # Terraform state and lock file.
  statement {
    sid       = "StateList"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }

  statement {
    sid       = "StateReadWrite"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/app/*"]
  }

  # Networking. Explicit actions so the role cannot launch instances.
  statement {
    sid = "Network"
    actions = [
      "ec2:Describe*",
      "ec2:CreateTags",
      "ec2:DeleteTags",
      "ec2:CreateVpc",
      "ec2:DeleteVpc",
      "ec2:ModifyVpcAttribute",
      "ec2:CreateSubnet",
      "ec2:DeleteSubnet",
      "ec2:ModifySubnetAttribute",
      "ec2:CreateInternetGateway",
      "ec2:DeleteInternetGateway",
      "ec2:AttachInternetGateway",
      "ec2:DetachInternetGateway",
      "ec2:CreateRouteTable",
      "ec2:DeleteRouteTable",
      "ec2:CreateRoute",
      "ec2:DeleteRoute",
      "ec2:ReplaceRoute",
      "ec2:AssociateRouteTable",
      "ec2:DisassociateRouteTable",
      "ec2:ReplaceRouteTableAssociation",
      "ec2:CreateSecurityGroup",
      "ec2:DeleteSecurityGroup",
      "ec2:AuthorizeSecurityGroupIngress",
      "ec2:AuthorizeSecurityGroupEgress",
      "ec2:RevokeSecurityGroupIngress",
      "ec2:RevokeSecurityGroupEgress",
      "ec2:ModifySecurityGroupRules",
      "ec2:UpdateSecurityGroupRuleDescriptionsIngress",
      "ec2:UpdateSecurityGroupRuleDescriptionsEgress",
      # EFS mount targets create network interfaces as the caller.
      "ec2:CreateNetworkInterface",
      "ec2:DeleteNetworkInterface",
      "ec2:ModifyNetworkInterfaceAttribute",
    ]
    resources = ["*"]

    condition {
      test     = local.region_scoped.test
      variable = local.region_scoped.variable
      values   = local.region_scoped.values
    }
  }

  statement {
    sid = "AppServices"
    actions = [
      "ecs:*",
      "elasticfilesystem:*",
      "elasticloadbalancing:*",
      "acm:*",
      "scheduler:*",
    ]
    resources = ["*"]

    condition {
      test     = local.region_scoped.test
      variable = local.region_scoped.variable
      values   = local.region_scoped.values
    }
  }

  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid       = "EcrAppRepository"
    actions   = ["ecr:*"]
    resources = ["arn:aws:ecr:${var.region}:${local.account_id}:repository/${var.project_name}"]
  }

  statement {
    sid       = "LogsDescribe"
    actions   = ["logs:DescribeLogGroups"]
    resources = ["*"]
  }

  statement {
    sid     = "LogsAppGroup"
    actions = ["logs:*"]
    resources = [
      "arn:aws:logs:${var.region}:${local.account_id}:log-group:/ecs/${var.project_name}",
      "arn:aws:logs:${var.region}:${local.account_id}:log-group:/ecs/${var.project_name}:*",
    ]
  }

  # The app's address and its certificate's validation records, in the
  # account's one zone.
  statement {
    sid = "DnsRead"
    actions = [
      "route53:ListHostedZones",
      "route53:ListHostedZonesByName",
      "route53:GetChange",
    ]
    resources = ["*"]
  }

  statement {
    sid = "DnsZone"
    actions = [
      "route53:GetHostedZone",
      "route53:ListResourceRecordSets",
      "route53:ListTagsForResource",
      "route53:ChangeResourceRecordSets",
    ]
    resources = [data.aws_route53_zone.main.arn]
  }

  # --- IAM: app roles only, and only with the boundary attached ---

  statement {
    sid = "AppRolesRequireBoundary"
    actions = [
      "iam:CreateRole",
      "iam:PutRolePermissionsBoundary",
      "iam:PutRolePolicy",
      "iam:DeleteRolePolicy",
    ]
    resources = [local.app_roles_arn]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.app_role_boundary.arn]
    }
  }

  statement {
    sid       = "AttachOnlyEcsExecutionPolicy"
    actions   = ["iam:AttachRolePolicy", "iam:DetachRolePolicy"]
    resources = [local.app_roles_arn]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.app_role_boundary.arn]
    }

    condition {
      test     = "ArnEquals"
      variable = "iam:PolicyARN"
      values   = ["arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"]
    }
  }

  # Safe without the boundary condition: none of these can grant permissions.
  statement {
    sid = "AppRolesManage"
    actions = [
      "iam:GetRole",
      "iam:DeleteRole",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies",
      "iam:ListInstanceProfilesForRole",
      "iam:GetRolePolicy",
    ]
    resources = [local.app_roles_arn]
  }

  statement {
    sid       = "PassAppRoles"
    actions   = ["iam:PassRole"]
    resources = [local.app_roles_arn]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com", "scheduler.amazonaws.com"]
    }
  }

  statement {
    sid       = "ServiceLinkedRoles"
    actions   = ["iam:CreateServiceLinkedRole"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "iam:AWSServiceName"
      values = [
        "ecs.amazonaws.com",
        "elasticloadbalancing.amazonaws.com",
        "elasticfilesystem.amazonaws.com",
      ]
    }
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  name   = "deploy"
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_deploy.json
}

output "github_deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}

output "app_role_boundary_arn" {
  value = aws_iam_policy.app_role_boundary.arn
}

# What has to exist before the app's own Terraform, in ../, can run: the
# bucket its state is kept in, and the role GitHub Actions deploys with. An
# admin applies it, with their own credentials:
#
#   gds aws once-training-sandbox-admin -- terraform apply
#
# Its own state is kept in the same bucket, under bootstrap/, which the
# deploy role can't read or change.

terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  backend "s3" {
    bucket       = "govuk-mobile-prototype-system-tfstate-046867677977"
    key          = "bootstrap/terraform.tfstate"
    region       = "eu-west-2"
    encrypt      = true
    use_lockfile = true
  }
}

variable "region" {
  type    = string
  default = "eu-west-2"
}

variable "project_name" {
  type    = string
  default = "govuk-mobile-prototype-system"
}

provider "aws" {
  region = var.region

  # The keys the account's other Terraform tags with.
  default_tags {
    tags = {
      Product     = "govuk-app"
      Service     = var.project_name
      Component   = "bootstrap"
      Environment = "sandbox"
      Owner       = "david.capper2@dsit.gov.uk"
      Source      = "https://github.com/alphagov/govuk-mobile-prototype-system"
      Project     = var.project_name
      ManagedBy   = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

# --- The bucket Terraform's state is kept in ---

resource "aws_s3_bucket" "state" {
  bucket = "${var.project_name}-tfstate-${data.aws_caller_identity.current.account_id}"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket = aws_s3_bucket.state.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    id     = "expire-old-state-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

data "aws_iam_policy_document" "state" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.state.arn,
      "${aws_s3_bucket.state.arn}/*",
    ]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = data.aws_iam_policy_document.state.json
}

output "state_bucket" {
  value = aws_s3_bucket.state.bucket
}

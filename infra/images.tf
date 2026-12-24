# The private bucket that images a designer adds to the chat on the Build page
# are kept in, for a day. Their browser sends each one straight here, with a
# permission the server signs for that one image, and only the server reads or
# deletes them: see AGENTS.md, "Images in the chat".
#
# It isn't versioned, so what's deleted is gone, and it's never backed up.

resource "aws_s3_bucket" "images" {
  # bootstrap/ allows the deploy role this one bucket, by this name.
  bucket = "${var.project_name}-images-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_public_access_block" "images" {
  bucket = aws_s3_bucket.images.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "images" {
  bucket = aws_s3_bucket.images.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# S3 deletes an image a day after it's sent, at the next midnight, by UTC, so
# it can be there for up to about two. The server gives nobody one that's over
# a day old, and deletes them itself when the chat's cleared, or its prototype
# deleted.
resource "aws_s3_bucket_lifecycle_configuration" "images" {
  bucket = aws_s3_bucket.images.id

  rule {
    id     = "delete-after-a-day"
    status = "Enabled"

    filter {}

    expiration {
      days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# Lets a browser on the site send an image, and nothing else.
resource "aws_s3_bucket_cors_configuration" "images" {
  bucket = aws_s3_bucket.images.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = ["https://${var.domain_name}"]
  }
}

data "aws_iam_policy_document" "images" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.images.arn,
      "${aws_s3_bucket.images.arn}/*",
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

resource "aws_s3_bucket_policy" "images" {
  bucket = aws_s3_bucket.images.id
  policy = data.aws_iam_policy_document.images.json
}

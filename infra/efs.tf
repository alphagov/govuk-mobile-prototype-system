# The store: one SQLite file in /app/data, on EFS so it outlives any task.
# The service runs a single task, so there's only ever one server writing.

resource "aws_efs_file_system" "data" {
  encrypted = true

  tags = { Name = "${var.project_name}-data" }
}

resource "aws_efs_mount_target" "data" {
  count = length(aws_subnet.public)

  file_system_id  = aws_efs_file_system.data.id
  subnet_id       = aws_subnet.public[count.index].id
  security_groups = [aws_security_group.efs.id]
}

# uid/gid 1000 is the `node` user the Dockerfile runs as.
resource "aws_efs_access_point" "data" {
  file_system_id = aws_efs_file_system.data.id

  posix_user {
    uid = 1000
    gid = 1000
  }

  root_directory {
    path = "/data"

    creation_info {
      owner_uid   = 1000
      owner_gid   = 1000
      permissions = "0750"
    }
  }
}

# AWS Backup copies the whole file system daily, and keeps each copy for 35
# days. That includes data/nightly.db, the consistent copy backup.tf makes
# first.
resource "aws_efs_backup_policy" "data" {
  file_system_id = aws_efs_file_system.data.id

  backup_policy {
    status = "ENABLED"
  }
}

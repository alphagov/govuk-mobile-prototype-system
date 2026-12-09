#!/usr/bin/env bash
# Builds the image, pushes it to ECR, and rolls it out to ECS. The Deploy
# workflow runs it. Arguments are passed on to the last `terraform apply`,
# such as -auto-approve.
set -euo pipefail

cd "$(dirname "$0")"
repo_root="$(git rev-parse --show-toplevel)"
region="eu-west-2"

tag="$(git rev-parse --short=12 HEAD)"
if [[ -n "$(git status --porcelain)" ]]; then
  tag="${tag}-dirty-$(date +%Y%m%d%H%M%S)"
fi

terraform init -input=false >/dev/null

# The repository must exist before an image can be pushed to it.
terraform apply -input=false -auto-approve -target=aws_ecr_repository.app
repo_url="$(terraform output -raw ecr_repository_url)"
repo_name="${repo_url#*/}"

# Tags can't be overwritten, so an image already pushed is used again.
if aws ecr describe-images --region "$region" --repository-name "$repo_name" \
    --image-ids "imageTag=${tag}" >/dev/null 2>&1; then
  echo "Image ${tag} is already in ECR"
else
  aws ecr get-login-password --region "$region" \
    | docker login --username AWS --password-stdin "${repo_url%%/*}"
  docker buildx build --platform linux/arm64 --push -t "${repo_url}:${tag}" "$repo_root"
fi

# Shows the plan and asks before applying it, unless -auto-approve is passed.
terraform apply -var "image_tag=${tag}" "$@"

echo "Deployed ${tag} to $(terraform output -raw url)"

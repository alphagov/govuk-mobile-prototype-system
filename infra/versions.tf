terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Shared by everyone who deploys. The bucket is made by bootstrap/.
  backend "s3" {
    bucket       = "govuk-mobile-prototype-system-tfstate-046867677977"
    key          = "app/terraform.tfstate"
    region       = "eu-west-2"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region

  # The keys the account's other Terraform tags with.
  default_tags {
    tags = {
      Product     = "govuk-app"
      Service     = var.project_name
      Component   = "app"
      Environment = "sandbox"
      Owner       = "david.capper2@dsit.gov.uk"
      Source      = "https://github.com/alphagov/govuk-mobile-prototype-system"
      Project     = var.project_name
      ManagedBy   = "terraform"
    }
  }
}

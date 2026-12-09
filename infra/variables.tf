variable "region" {
  type    = string
  default = "eu-west-2"
}

variable "project_name" {
  type    = string
  default = "govuk-mobile-prototype-system"
}

variable "image_tag" {
  description = "Tag of the image in ECR to run. Set by deploy.sh."
  type        = string
  default     = null
}

variable "domain_name" {
  description = "The address people reach the service at, over HTTPS. Invitation links start with it."
  type        = string
  default     = "app-prototypes.sandbox.training.once.service.gov.uk"
}

variable "hosted_zone_name" {
  description = "The Route 53 public zone domain_name is in."
  type        = string
  default     = "sandbox.training.once.service.gov.uk"
}

variable "allowed_cidr_blocks" {
  description = "Addresses allowed to reach the load balancer."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "task_cpu" {
  type    = number
  default = 256
}

variable "task_memory" {
  type    = number
  default = 512
}

variable "log_retention_days" {
  type    = number
  default = 30
}

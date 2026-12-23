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

variable "allowed_email_domains" {
  description = "The domains people may sign in with an email address at, comma separated. Matched exactly, so not their subdomains."
  type        = string
  default     = "dsit.gov.uk"
}

variable "admins" {
  description = "The addresses of the admins, who, signed in, may see and change every designer's prototypes, and restore deleted ones. Only a session makes an admin: their agents' tokens reach only their own prototypes."
  type        = list(string)
  default     = []
}

variable "notify_template_id" {
  description = "The id of the sign-in email's template in GOV.UK Notify. Until it's set, signing in isn't available. Set it only once the API key is in Parameter Store, at notify_api_key_parameter, and bootstrap/ has been applied: see AGENTS.md."
  type        = string
  default     = "8a4b8571-636b-4b5a-aa98-cb76a1ccff5b"
}

variable "notify_api_key_parameter" {
  description = "The name of the SecureString in SSM Parameter Store that holds the GOV.UK Notify API key. It's made by hand, and Terraform never reads its value. bootstrap/ allows the server's roles to read this one parameter."
  type        = string
  default     = "/govuk-mobile-prototype-system/notify-api-key"
}

variable "built_in_agent" {
  description = "Whether the designers listed in Parameter Store, at agent_designers_parameter, have an agent built in to the Build page: Claude, on Amazon Bedrock. Switch it on only once bootstrap/ has been applied and the parameter is there, as the server can't start without it: see AGENTS.md."
  type        = bool
  default     = false
}

variable "agent_designers_parameter" {
  description = "The name of the SecureString in SSM Parameter Store that holds the addresses of the designers who have the built-in agent, comma separated. It's made by hand, and Terraform never reads its value. bootstrap/ allows the server's roles to read this one parameter."
  type        = string
  default     = "/govuk-mobile-prototype-system/agent-designers"
}

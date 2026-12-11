variable "image" {
  description = "The public Rythm image pinned to its full source commit SHA."
  type        = string
  default     = "ghcr.io/shadnevermore/rythm:a931494b975cd92e61b17e4434323615832060d3"
}

variable "internal_port" {
  description = "The port Rythm listens on inside the container, passed as PORT."
  type        = number
  default     = 8080
}

variable "host_port" {
  description = "The published host port used to reach Rythm and its health endpoint."
  type        = number
  default     = 8080
}

variable "restart_policy" {
  description = "The Docker restart policy for the Rythm container."
  type        = string
  default     = "no"

  validation {
    condition     = contains(["no", "on-failure", "always", "unless-stopped"], var.restart_policy)
    error_message = "Use no, on-failure, always or unless-stopped."
  }
}

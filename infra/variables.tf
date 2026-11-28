variable "image" {
  description = "The public Rythm image pinned to its full source commit SHA."
  type        = string
  default     = "ghcr.io/shadnevermore/rythm:e15fa6fdbfc5325e89aca7c8fa150b158c8fbaf2"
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

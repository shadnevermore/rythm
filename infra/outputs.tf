output "healthz_url" {
  description = "The health endpoint exposed by the Terraform-managed container."
  value       = "http://localhost:${var.host_port}/healthz"
}

output "container_id" {
  description = "The Docker container ID, also visible in docker ps."
  value       = docker_container.app.id
}

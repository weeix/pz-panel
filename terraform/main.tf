# Creates an Oracle user that can see and power one VM, and nothing else.
# Made for OCI Resource Manager, which signs in and fills in tenancy_ocid and region by itself.

terraform {
  required_version = ">= 1.2"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = ">= 5.0"
    }
  }
}

variable "tenancy_ocid" {
  type = string
}

variable "region" {
  type        = string
  description = "Region of the VM"
}

variable "compartment_ocid" {
  type        = string
  description = "Compartment of the VM. Only used to list VMs in the form"
  default     = ""
}

variable "instance_id" {
  type        = string
  description = "The VM that runs the game"
}

variable "public_key" {
  type        = string
  description = "Public key from the panel's setup page, with or without its BEGIN and END lines"
}

variable "name" {
  type        = string
  description = "Name for the new Oracle user, group and policy. It must not be in use yet"
  default     = "pz-panel"
}

provider "oci" {
  region = var.region
}

# Oracle only accepts changes to users and policies in the home region.
data "oci_identity_region_subscriptions" "all" {
  tenancy_id = var.tenancy_ocid
}

provider "oci" {
  alias  = "home"
  region = one([for r in data.oci_identity_region_subscriptions.all.region_subscriptions : r.region_name if r.is_home_region])
}

resource "oci_identity_user" "panel" {
  provider       = oci.home
  compartment_id = var.tenancy_ocid
  name           = var.name
  description    = "pz-panel: see and power one VM"
  # Oracle wants an address that no other user in the tenancy has. Nobody reads this one, and the panel never needs it.
  email = "${var.name}@example.com"
}

resource "oci_identity_group" "panel" {
  provider       = oci.home
  compartment_id = var.tenancy_ocid
  name           = var.name
  description    = "pz-panel: see and power one VM"
}

resource "oci_identity_user_group_membership" "panel" {
  provider = oci.home
  user_id  = oci_identity_user.panel.id
  group_id = oci_identity_group.panel.id
}

resource "oci_identity_policy" "panel" {
  provider       = oci.home
  compartment_id = var.tenancy_ocid
  name           = var.name
  description    = "pz-panel: see and power one VM"
  statements = [
    "Allow group id ${oci_identity_group.panel.id} to {INSTANCE_READ, INSTANCE_POWER_ACTIONS} in tenancy where target.instance.id = '${var.instance_id}'",
  ]
}

locals {
  key_text = replace(replace(var.public_key, "/-----[^-]+-----/", ""), "/\\s/", "")
}

resource "oci_identity_api_key" "panel" {
  provider  = oci.home
  user_id   = oci_identity_user.panel.id
  key_value = "-----BEGIN PUBLIC KEY-----\n${join("\n", regexall(".{1,64}", local.key_text))}\n-----END PUBLIC KEY-----\n"
}

output "OCI_ACCESS" {
  description = "Save this in Cloudflare as OCI_ACCESS"
  value       = join("/", [var.tenancy_ocid, oci_identity_user.panel.id, oci_identity_api_key.panel.fingerprint, var.region, var.instance_id])
}

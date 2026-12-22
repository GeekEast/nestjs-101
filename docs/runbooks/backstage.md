# Retired local portal

The [developer CLI](developer.md) and [contract workflow](../engineering/api-design.md#cloud-contract-workflow) replace this runbook. See [ADR 0020](../decisions/0020-developer-cli.md). If migrating a previous local installation, stop its Compose project from the old checkout and copy only trusted discovery preferences into the ignored root `.local/discovery.env`. Keep old database files and credentials private.

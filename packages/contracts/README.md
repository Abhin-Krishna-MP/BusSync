# Shared contracts

A owns the common and transport directories, the package config and the export index. B owns people and engagement. Review changes with each consumer before merging them.

Entity IDs are canonical lowercase MongoDB ObjectId strings. UTC timestamps are ISO 8601 with a `Z` suffix. Service dates use `YYYY-MM-DD` in Asia/Kolkata and must come from the scheduled run. Lifecycle values use snake case on the wire. Capability names and cursor limit caps belong to the owning endpoint and need agreement before implementation. Role membership alone grants no resource access. The event envelope carries JSON data. Producers own event payload schemas and consumers validate audience and version before applying updates.

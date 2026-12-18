# Event adapter

Developer A owns the `EventBus` interface and transport. `EVENT_ADAPTER=disabled` is the Phase 0 default. The memory implementation is available for local and test callers only. It fans out within one process, exposes subscription cleanup and has no durability.

When there are domain publishers, compose the chosen adapter with the committed outbox and the Socket.IO gateway. Verify current identity and resource authorization for connections and every room subscription, invalidate access on revocation, and validate cross-instance delivery and snapshot recovery on the deployment target. Developer B owns engagement payloads, audience policy and push dispatch.

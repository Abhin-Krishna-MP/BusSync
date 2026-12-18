# Durable outbox

Developer A owns outbox persistence, bounded dispatch and idempotency. Add transaction-aware enqueue and a replaceable publisher. Retry and reconcile committed records without relying on an always-running Vercel process.

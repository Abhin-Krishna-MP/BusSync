# API

Developer A owns the listener, router composition and infrastructure. Developer B owns the people and engagement modules plus authentication and authorization middleware. Use the module README files and Section 16 of the project specification for handoffs.

The local listener is `src/server.ts`. Vercel uses the default Express export in `app.ts`. Both compose `src/app.ts` and use the same request, error and readiness middleware. MongoDB connects lazily and reuses a bounded connection pool. A failed initial connection can be retried by the next request. Public health returns 200 when the ping succeeds and a generic 503 when it fails. The protected operations placeholder rejects every request until identity and a specific scope policy are configured.

Within a domain, register route handlers at the edge, parse request inputs with shared Zod contracts, call the domain service from the controller and encapsulate persistence in the owning repository/model. A mounts the exported routers. Cross-domain callers use services and DTOs. Create files for these layers as a module is implemented.

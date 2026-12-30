# Push delivery

Developer B owns the FCM HTTP v1 sender. The calling environment supplies an OAuth access-token provider. Push content is a generic notice with a link to the authenticated source. The notification service owns recipient authorization, leases, retries, and invalid-token cleanup.

See the [Developer B integration guide](../../modules/auth/README.md).

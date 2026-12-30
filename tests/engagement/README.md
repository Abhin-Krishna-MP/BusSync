# Developer B verification

The MongoDB-backed workflow suite verifies authentication, MFA, scope changes, exact-trip manifests, assignment archive, leave and boarding, moderation, targeting, operational-notice replay, sanitized exports, and private inboxes. The FCM test exchanges an assertion and exercises response handling against a stubbed provider.

Run the API and browser checks on disposable synthetic data. In one terminal, start the demo using a local MongoDB replica set and a fresh `busync_preview_*` database.

```bash
BUSYNC_DEMO_MONGODB_URI='mongodb://127.0.0.1:27017/busync_preview_browser?directConnection=true' \
  npm run dev:demo -w @busync/web
```

In another terminal, set the local Chrome executable and demo URL to include the browser test. Set `BUSYNC_TEST_MONGODB_URI` to include the database-backed tests. The API tests allocate and remove their own `busync_test_*` database. The browser uses a temporary profile and the seeded student.

```bash
BUSYNC_TEST_WEB_URL='http://localhost:5173' \
BUSYNC_TEST_CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
BUSYNC_TEST_MONGODB_URI='mongodb://127.0.0.1:27017/admin?directConnection=true' \
  npm test
```

The Chrome check covers password visibility, 320–430 px layouts, keyboard focus in the mobile menu, leave preview, desktop navigation, and rejection of an admin route for a student. Run `npm run lint`, `npm run typecheck`, and `npm run build` before merging.

For the institution pilot, walk through one assigned student, one authorized staff member, and one administrator. Check assigned stop and cutoff wording, review a moderation report, record attendance while the driver confirms a safe stopped state, and verify the recipient inbox against the source announcement. Record the role, device, service date, action, expected result, actual result, and follow-up owner. Real device delivery and transport workflow sign-off require the deployed integrations.

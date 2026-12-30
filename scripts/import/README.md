# People provisioning

Developer B owns student import and bootstrap provisioning. Administrators can preview and import a CSV from **Users & roles**. The required columns are `name,email,studentNumber,department,year`. Preview reports duplicate or invalid rows. Commit imports valid rows and returns private one-time activation links.

For first-administrator provisioning, see [Developer B API and integration](../../apps/api/src/modules/auth/README.md).

# MongoDB backup and restore drill

Use a MongoDB backup tool configuration file outside the repository with permissions
restricted to the operator. Supply a dedicated backup or restore credential for the
appropriate environment. Keep archives encrypted at rest and off the API host.

For an Atlas environment, use the verified snapshot and point-in-time controls available
for the selected plan. For a synthetic database or quiesced replica-set deployment, run
the Database Tools commands below using a private archive destination. A database-filtered
dump does not capture a concurrent-write-consistent history. Confirm the restore objective
and either pause writers or use the deployment's consistent snapshot facility.

```bash
umask 077
mongodump --config="$BUSYNC_BACKUP_CONFIG" --db="$BUSYNC_SOURCE_DB" --archive="$BUSYNC_ARCHIVE" --gzip
mongorestore --config="$BUSYNC_RESTORE_CONFIG" --archive="$BUSYNC_ARCHIVE" --gzip \
  --nsFrom="${BUSYNC_SOURCE_DB}.*" --nsTo="${BUSYNC_SCRATCH_DB}.*" --stopOnError
```

Choose a new, empty database on the isolated restore target. Record elapsed time and
archive size. Compare the counts for services, schedules, trips, manifests and audit records,
then verify a representative route snapshot and access rules through the API. Keep the
source database and test archive until the verification is complete. Retention and
production restoration require the college's operating policy and pilot sign-off.

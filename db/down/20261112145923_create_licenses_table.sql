-- WARNING: on a database where the api created `licenses` before this migration existed, this
-- drops that pre-existing table and its rows too. Back up licenses before reverting this one.
DROP TABLE IF EXISTS licenses;

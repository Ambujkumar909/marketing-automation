#!/bin/sh
# Runs once, on the first start of an empty database volume. The app gets its own
# non-superuser role, so row-level security applies to every query it makes.
set -eu
psql -v ON_ERROR_STOP=1 --username postgres -v pw="$(cat /run/secrets/db_app)" <<'SQL'
create role relay_app login password :'pw';
create database relay owner relay_app;
revoke all on database relay from public;
SQL

#!/bin/sh
# Runs once, on the first start of an empty database volume. The app gets its own
# non-superuser role, so row-level security applies to every query it makes.
set -eu
# Read the password on its own line: inside a command argument a failed read would go unnoticed
# and create the role with an empty password.
pw=$(cat /run/secrets/db_app)
if [ -z "$pw" ]; then
  echo "relay: /run/secrets/db_app is empty or unreadable; see README (Linux hosts) and recreate the volume" >&2
  exit 1
fi
psql -v ON_ERROR_STOP=1 --username postgres -v pw="$pw" <<'SQL'
create role relay_app login password :'pw';
create database relay owner relay_app;
revoke all on database relay from public;
\c relay
-- Vector search for competitor intelligence. Only a superuser can install it; the app role cannot.
create extension if not exists vector;
SQL

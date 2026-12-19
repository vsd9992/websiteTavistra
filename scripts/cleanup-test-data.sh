#!/usr/bin/env bash
# Safe cleanup utility for synthetic @tavistra-test.in E2E records.
# Dry-run by default; pass --apply to execute deletions.
# Usage: bash scripts/cleanup-test-data.sh [--apply]
set -euo pipefail

APPLY=0
if [ "${1:-}" = "--apply" ]; then
  APPLY=1
fi

EMAIL_PATTERN="%@tavistra-test.in"

echo "Checking synthetic test records matching '${EMAIL_PATTERN}'..."
psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 <<SQL
SELECT id, email, name, "createdAt" FROM "User" WHERE email ILIKE '${EMAIL_PATTERN}';
SELECT id, "orderNumber", "customerEmail", status, "totalAmount" FROM "Order" WHERE "customerEmail" ILIKE '${EMAIL_PATTERN}';
SELECT id, "ticketNumber", email, status FROM "SupportTicket" WHERE email ILIKE '${EMAIL_PATTERN}';
SELECT id, "inquiryNumber", email, status FROM "BulkInquiry" WHERE email ILIKE '${EMAIL_PATTERN}';
SQL

if [ "$APPLY" -eq 0 ]; then
  echo ""
  echo "DRY RUN ONLY — no rows deleted. Re-run with --apply to remove these records."
  exit 0
fi

echo ""
echo "Deleting synthetic test records matching '${EMAIL_PATTERN}'..."
psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 <<SQL
BEGIN;
DELETE FROM "Payment" WHERE "orderId" IN (SELECT id FROM "Order" WHERE "customerEmail" ILIKE '${EMAIL_PATTERN}');
DELETE FROM "OrderItem" WHERE "orderId" IN (SELECT id FROM "Order" WHERE "customerEmail" ILIKE '${EMAIL_PATTERN}');
DELETE FROM "Order" WHERE "customerEmail" ILIKE '${EMAIL_PATTERN}';
DELETE FROM "TicketMessage" WHERE "ticketId" IN (SELECT id FROM "SupportTicket" WHERE email ILIKE '${EMAIL_PATTERN}');
DELETE FROM "SupportTicket" WHERE email ILIKE '${EMAIL_PATTERN}';
DELETE FROM "BulkInquiry" WHERE email ILIKE '${EMAIL_PATTERN}';
DELETE FROM "WishlistItem" WHERE "userId" IN (SELECT id FROM "User" WHERE email ILIKE '${EMAIL_PATTERN}');
DELETE FROM "CustomerAddress" WHERE "userId" IN (SELECT id FROM "User" WHERE email ILIKE '${EMAIL_PATTERN}');
DELETE FROM "User" WHERE email ILIKE '${EMAIL_PATTERN}';
COMMIT;
SQL
echo "Cleanup complete."

/** SQL Server error numbers for unique constraint (2627) and unique index (2601) violations. */
const DUPLICATE_KEY_ERRORS = [2601, 2627];

/**
 * True when a query failed because it broke a unique constraint or unique index.
 * TypeORM's QueryFailedError carries the driver's error number on itself or on
 * driverError, depending on the version.
 */
export function isDuplicateKeyError(error: unknown): boolean {
  const e = error as
    | { number?: unknown; driverError?: { number?: unknown } }
    | null
    | undefined;
  const errorNumber = e?.number ?? e?.driverError?.number;
  return (
    typeof errorNumber === 'number' &&
    DUPLICATE_KEY_ERRORS.includes(errorNumber)
  );
}

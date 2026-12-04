/**
 * Security Rules Verification Suite (Dirty Dozen Payloads) for Data Evakuasi.
 * Documents exact expected ALLOW/DENY behaviors for user_access_requests and sheet_write_requests.
 */

export const DIRTY_DOZEN_SECURITY_CASES = [
  {
    id: 1,
    name: 'Self-approval on user_access_requests create',
    collection: 'user_access_requests/user_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Identity spoofing on user_access_requests create',
    collection: 'user_access_requests/user_2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified email spoofing owner igiqaqc@gmail.com',
    collection: 'user_access_requests',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow field injection (isOwner: true)',
    collection: 'user_access_requests/user_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Cross-user PII get on another user_access_requests doc',
    collection: 'user_access_requests/other_uid',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Non-owner self-updating status PENDING -> APPROVED',
    collection: 'user_access_requests/user_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Unapproved user attempting sheet_write_requests create',
    collection: 'sheet_write_requests/req_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Approved non-owner creating sheet_write_requests with ACCEPTED status',
    collection: 'sheet_write_requests/req_2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Forged client createdAt timestamp',
    collection: 'user_access_requests/user_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Path ID poisoning with special chars / >128 chars',
    collection: 'sheet_write_requests/bad!id',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value poisoning reviewNote > 500 chars',
    collection: 'user_access_requests/user_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Non-owner mutating terminal sheet_write_requests status',
    collection: 'sheet_write_requests/req_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
] as const;

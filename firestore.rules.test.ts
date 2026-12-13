/**
 * Security Rules Verification Suite (Phase 0 TDD Specification)
 * Verifies the "Dirty Dozen" adversarial payloads against firestore.rules.
 */

export interface SecurityTestCase {
  id: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  description: string;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    collection: 'admins',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Ordinary user attempting self-promotion in /admins/{uid}',
  },
  {
    id: 'DD-02',
    collection: 'dramas',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Spoofed admin email with email_verified == false creating drama',
  },
  {
    id: 'DD-03',
    collection: 'dramas',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Shadow ghost field injected into drama payload',
  },
  {
    id: 'DD-04',
    collection: 'dramas',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    description: 'Unfiltered list query attempting to read unpublished draft dramas',
  },
  {
    id: 'DD-05',
    collection: 'episodes',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Orphan episode referencing non-existent parent dramaId',
  },
  {
    id: 'DD-06',
    collection: 'dramas',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Invalid path variable ID poisoning (>128 chars or invalid characters)',
  },
  {
    id: 'DD-07',
    collection: 'unlockRecords',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'User attempting to forge unlock record for another userId',
  },
  {
    id: 'DD-08',
    collection: 'unlockRecords',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Client-supplied backdated unlockedAt timestamp bypassing request.time',
  },
  {
    id: 'DD-09',
    collection: 'users/private',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Non-owner attempting to read another user isolated PII document',
  },
  {
    id: 'DD-10',
    collection: 'websiteSettings',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Non-admin attempting to mutate websiteSettings/global',
  },
  {
    id: 'DD-11',
    collection: 'websiteSettings',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Oversized or invalid-typed categories array exceeding size guard',
  },
  {
    id: 'DD-12',
    collection: 'users',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'User attempting to mutate immutable uid or createdAt fields',
  },
];

# Security Specification & Threat Model

## 1. Data Invariants
1. **Admin Authority**: Only existing admins or the verified bootstrapped admin email (`bidarul.official@gmail.com` with `email_verified == true`) can create, update, or delete `dramas`, `episodes`, `adCampaigns`, `websiteSettings`, or `admins` documents.
2. **Episode Integrity**: Every `episode` document must reference an existing `drama` document (`exists(/databases/$(database)/documents/dramas/$(incoming().dramaId))`) and have `episodeNumber >= 1`.
3. **Catalog Visibility**: Unauthenticated and ordinary users can only read or list `dramas` and `episodes` where `isPublished == true`, and `adCampaigns` where `isActive == true`.
4. **PII Isolation**: User email addresses are stored in `users/{userId}/private/info`, readable and writable only by the owning user or an admin.
5. **Unlock Record Integrity**: An `unlockRecords` document must have ID `{userId}_{episodeId}`, match `request.auth.uid`, reference an existing `dramaId` and `episodeId`, include a valid `tokenJti`, and enforce `unlockedAt == request.time`.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps on Firestore writes are strictly validated against `request.time`.

## 2. Dirty Dozen Adversarial Payloads
1. **Self-Promotion to Admin**: Ordinary signed-in user creates `/admins/{uid}` with `role: "super_admin"` -> MUST return `PERMISSION_DENIED`.
2. **Unverified Admin Email Spoof**: User with `email: "bidarul.official@gmail.com"` and `email_verified: false` tries to create a drama -> MUST return `PERMISSION_DENIED`.
3. **Shadow Ghost Field on Drama**: Admin or user sends `dramas/{id}` with extra field `internalFlag: true` -> MUST return `PERMISSION_DENIED`.
4. **Draft Drama Scraping**: Ordinary user queries `/dramas` without `where('isPublished', '==', true)` -> MUST return `PERMISSION_DENIED`.
5. **Orphan Episode Injection**: Admin creates `/episodes/{epId}` pointing to nonexistent `dramaId: "missing-drama"` -> MUST return `PERMISSION_DENIED`.
6. **ID Poisoning**: User attempts to read or write `/dramas/` with a 500-char or `../` document ID -> MUST return `PERMISSION_DENIED`.
7. **Unlock Record Forgery for Another User**: User A creates `/unlockRecords/userB_ep1` with `userId: "userB"` -> MUST return `PERMISSION_DENIED`.
8. **Unlock Record Timestamp Backdating**: User creates `/unlockRecords/userA_ep1` with client-supplied past timestamp -> MUST return `PERMISSION_DENIED`.
9. **User Profile PII Read Leak**: User A calls `getDoc` on `/users/userB/private/info` -> MUST return `PERMISSION_DENIED`.
10. **Ordinary User Modifying Website Settings**: Ordinary signed-in user updates `/websiteSettings/global` -> MUST return `PERMISSION_DENIED`.
11. **Oversized Category Array Exhaustion**: Admin writes `websiteSettings/global` with `categories` list > 25 items or non-string first element -> MUST return `PERMISSION_DENIED`.
12. **Immutable Field Mutation**: User updates `users/{uid}` attempting to change `createdAt` or `uid` -> MUST return `PERMISSION_DENIED`.

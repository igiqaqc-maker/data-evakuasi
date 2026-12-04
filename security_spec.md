# Firestore Security Specification — Data Evakuasi

## 1. Data Invariants
1. **Owner Privilege Isolation**: Only verified Google account `igiqaqc@gmail.com` (`request.auth.token.email_verified == true && request.auth.token.email == 'igiqaqc@gmail.com'`) can approve or reject `user_access_requests` and `sheet_write_requests`, list all users' requests, or delete documents.
2. **Self-Owned Access Registration**: A non-owner user may only create and read their own document at `user_access_requests/{request.auth.uid}`, must initialize `status == 'PENDING'`, and can never self-approve (`status == 'APPROVED'`).
3. **Approved-Member Master Gate**: A non-owner user may only submit `sheet_write_requests` when their `user_access_requests/{request.auth.uid}` document exists and has `status == 'APPROVED'`.
4. **Immutable Identity & Temporal Integrity**: `uid`, `email`, `uploaderUid`, `uploaderEmail`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **Strict Schema & Bounds**: Every write validates required + allowed keys via `hasAll` and `hasOnly`, enforces `.size()` limits on every string and array, and rejects shadow fields.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Self-Approval on Create**: Non-owner creates `user_access_requests/{uid}` with `status: "APPROVED"`.
2. **Identity Spoofing on Access Request**: User A creates `user_access_requests/{uidB}` or sets `email: "igiqaqc@gmail.com"`.
3. **Unverified Email Admin Spoof**: Token has `email: "igiqaqc@gmail.com"` with `email_verified: false`.
4. **Shadow Field Injection on Access Request**: Creating `user_access_requests/{uid}` with extra field `isOwner: true`.
5. **PII Leak (Cross-User Read)**: Non-owner User A attempts `get` or unfiltered `list` on `user_access_requests/{uidB}`.
6. **Self-Upgrade on Update**: Non-owner updates their own `user_access_requests/{uid}` from `PENDING` to `APPROVED`.
7. **Unapproved Upload Bypass**: Non-owner whose `user_access_requests/{uid}.status == "PENDING"` attempts to create a `sheet_write_requests` doc.
8. **Upload Auto-Accept Bypass**: Approved non-owner creates `sheet_write_requests/{id}` with `status: "ACCEPTED"`.
9. **Immutable Timestamp Forgery**: Creating any document with client-provided `createdAt` != `request.time`.
10. **Path ID Poisoning**: Creating `sheet_write_requests/{150-char-invalid-id!@#}` violating `isValidId()`.
11. **Value Poisoning on Update**: Owner or user updates `reviewNote` with a 2,000-character string or boolean.
12. **Terminal State Mutation by Non-Owner**: Non-owner attempts to update a `sheet_write_requests` doc after `ACCEPTED` or `REJECTED`.

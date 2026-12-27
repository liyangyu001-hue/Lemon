# MuseOS Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Tenant Ownership**: Every document under `/users/{userId}/**` belongs exclusively to `userId`. Only the authenticated, email-verified user with `request.auth.uid == userId` may read, list, create, update, or delete their workspace and subcollections.
2. **Master Gate Parent Existence**: Subcollection documents (`notes`, `events`, `agents`, `tasks`, `workflows`, `coworkSessions`) can only be created or modified when the parent `/users/{userId}` workspace document exists and matches `request.auth.uid`.
3. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` can never change after creation; `createdAt` and `updatedAt` must equal `request.time`.
4. **Terminal State Locking**: A `CompanyTask` or `CoworkSession` with `status == 'archived'` is permanently locked from further mutations.
5. **Bounded Payloads & Strict Schemas**: Every string has explicit `.size()` bounds matching `firebase-blueprint.json`; every array is strictly bounded (`tags <= 10`, `skills <= 10`, `steps <= 10`, `participantAgentIds <= 8`, `messages <= 30`); no unknown shadow fields are allowed on create or update.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read**: User B attempts `get` on `/users/userA/notes/note1` -> DENIED.
2. **Cross-Tenant Spoofed Owner**: User A attempts `create` on `/users/userA/notes/note1` with `ownerId: "userB"` -> DENIED.
3. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts `create` on `/users/userA/notes/note1` -> DENIED.
4. **Shadow Ghost Field**: User A attempts `create` on `/users/userA/agents/a1` with extra field `isAdmin: true` -> DENIED (`hasOnly` check).
5. **ID Poisoning**: User A attempts `create` on `/users/userA/notes/bad..id$with/chars` -> DENIED (`isValidId`).
6. **Denial of Wallet Oversized String**: User A attempts `create` on `/users/userA/notes/n1` with 25,000-char `content` -> DENIED (`size() <= 20000`).
7. **Unbounded Array Attack**: User A attempts `create` on `/users/userA/notes/n1` with 15 tags -> DENIED (`tags.size() <= 10`).
8. **Client-Forged Timestamp**: User A attempts `create` with client timestamp `createdAt != request.time` -> DENIED.
9. **Immutable Field Mutation**: User A attempts `update` on `/users/userA/tasks/t1` modifying `createdAt` or `ownerId` -> DENIED.
10. **Terminal State Mutation**: User A attempts `update` on `/users/userA/tasks/t1` where `existing().status == 'archived'` -> DENIED.
11. **Value Poisoning on Allowed Key**: User A attempts `update` on `/users/userA/events/e1` setting `priority: "super-urgent"` (not in enum) -> DENIED.
12. **Blanket List Scraping**: User B attempts `list` on `/users/userA/notes` without matching `resource.data.ownerId == request.auth.uid` -> DENIED.

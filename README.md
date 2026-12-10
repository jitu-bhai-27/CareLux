# CareLux — Milestone 1: Patient app + backend

Home-doctor booking for Delhi. Patients pay the doctor directly; the platform takes no patient payments.

## Layout
- `backend/` Node 22 + TypeScript + Express + PostgreSQL 16 (`pgcrypto`, `citext`)
- `apps/patient/` Expo SDK 58 (React Native) app for iOS and Android
- `packages/design-tokens/` shared design tokens (`sync-tokens.sh` copies the patient app's file to the others)

## Backend
```
cd backend && npm install
export DATABASE_URL=postgres://user:pass@host:5432/carelux
export JWT_SECRET=<long random string>        # required
export UPLOAD_DIR=/var/carelux/uploads        # chat/visit attachments
npx tsx src/db/migrate.ts                     # schema
npx tsx src/db/seed.ts                        # specialties, triage keywords
npx tsx src/db/seed.ts --demo                 # fictional demo doctors (refuses in production)
npx tsx src/main.ts                           # API + WebSocket (/ws) on :4000
npm test                                      # needs Postgres; set TEST_DATABASE_URL
```
In development the OTP is returned in the API response. In production the SMS sender is a stub: plug in a DLT-registered provider in `src/auth/sms.ts` first.

## Patient app
```
cd apps/patient && npm install
EXPO_PUBLIC_API_URL=http://<your-machine-ip>:4000 npx expo start
npm run typecheck && npm test
```
Android emulator defaults to `http://10.0.2.2:4000`. Real devices need your machine's LAN IP.

## Not done / known gaps
See the milestone report delivered with this archive.

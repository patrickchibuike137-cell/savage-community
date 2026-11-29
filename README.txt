SAVAGE COMMUNITY — PREVIOUS DESIGN + LOCALHOST BACKEND
======================================================

This build restores the earlier Savage frontend design (the dark navy/orange
login and dashboard design) and keeps its matching HTML, CSS and browser JS.
The backend has been adapted to work locally with backend/db.json.

NO NEON / NO DATABASE URL
-------------------------
The local backend does not use Neon, PostgreSQL or DATABASE_URL.
It stores local accounts and product adverts in backend/db.json.
Uploaded product photos are stored in backend/uploads.

FOLDER STRUCTURE
----------------
Savage/
  backend/
    .env
    .env.example
    db.json
    package.json
    server.js
    uploads/
  frontend/
    index.html
    style.css
    script.js

KEEP YOUR BACKUP
----------------
Do not overwrite or delete Savage Backup.
Extract this ZIP into a separate folder first. You can name the extracted
folder Savage Local Test. Open that folder in VS Code.

HOW TO RUN ON WINDOWS
---------------------
1. Open the extracted Savage Local Test folder in VS Code.
2. Open Terminal > New Terminal.
3. Type: cd backend
4. Press Enter.
5. Type: npm.cmd install
6. Press Enter and wait for installation to finish.
7. Type: npm.cmd start
8. Keep that terminal open while testing.
9. Open Firefox and visit: http://localhost:5000

HEALTH CHECK
------------
Visit: http://localhost:5000/api/health
The response should say that the local backend is running and Neon is not used.

LOCAL DATA
----------
Accounts and product adverts are stored in backend/db.json.
Uploaded photos are stored in backend/uploads.
Do not delete either if you want to keep local test data.

IMPORTANT NOTES
---------------
- This keeps the earlier frontend design; it is not the newer redesigned page.
- The backend API is matched to that earlier frontend.
- Local test accounts and adverts are separate from your old Neon database.
- Existing Neon accounts and products are not automatically copied into db.json.
- Live MTN Mobile Money / Orange Money payments are not enabled.
- Before public deployment, use secure production database and file storage,
  HTTPS, and approved payment-provider verification.

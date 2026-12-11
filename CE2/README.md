# CampusFlow AI — CE2 (Node.js, Express & MongoDB MVC Backend)

This directory contains the complete **CampusFlow AI** backend API following an MVC + Services architecture. It powers both the **CE1** vanilla HTML/CSS/JS frontend and the **FE** React + Vite frontend.

---

## Architecture (MVC + Intelligence Services)

```text
CE2/
├── server.js                  # Express entry point, CORS, health check, graceful shutdown
├── nodemon.json               # Nodemon watch config
├── package.json               # Backend dependencies & test scripts
├── .env.example               # Environment variable template
├── config/
│   ├── db.js                  # MongoDB / Mongoose connection helper
│   └── envValidator.js        # Startup environment validation
├── models/                    # Mongoose schemas (User, Subject, Task, Exam, AttendanceSession, OtpVerification, ReminderLog, StudyPlan, AcademicRecord, CodeBrigadeSession)
├── controllers/               # Route request/response handlers
├── routes/                    # Express route definitions (/api/auth, /api/subjects, /api/tasks, /api/exams, /api/attendance, /api/records, /api/study-plans, /api/chat, /api/ai, /api/reminders, /api/contact, /api/* intelligence)
├── middleware/                # JWT auth (protect/optionalProtect), rate limiting, security headers, multer upload, error handling
├── services/                  # Priority, Risk, Conflict, Analytics, Recommendation, Study Planner, Email, OTP, Gemini Chat, Document Parser, Smart Reminders, Code Brigade connector
├── utils/                     # Attendance calculation formulas
├── scripts/                   # Utility CLI scripts
├── seed/                      # Demo seed dataset
├── uploads/avatars/           # Uploaded profile photos (gitignored except .gitkeep)
└── test_*.js                  # Automated verification suites
```

---

## Setup & Running Locally

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and set your credentials:
```bash
cp .env.example .env
```
Required variables:
- `PORT=8000`
- `MONGODB_URI` (or `MONGODB_LOCAL_URI`)
- `JWT_SECRET` (minimum 32 characters)
- `CLIENT_URL` (e.g. `http://localhost:5173,http://localhost:5500`)

Optional feature variables:
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` (Email OTP, password reset, Smart Reminders)
- `GOOGLE_CLIENT_ID` (Google OAuth 2.0 Sign-In)
- `GEMINI_API_KEY`, `GEMINI_MODEL` (AI Chatbot & AI Academic Scanner)
- `REMINDER_CRON_SCHEDULE`, `ENABLE_SMART_REMINDERS` (Hourly cron alerts)

### 3. Run the Server
```bash
# Development mode (nodemon)
npm run dev

# Production mode
npm start
```

Health check: `GET http://localhost:8000/api/health`

### 4. Run Automated Tests
```bash
npm test
```
Individual suites:
- `npm run test:math`
- `npm run test:records`
- `npm run test:onboarding`
- `npm run test:chat`
- `npm run test:google`
- `npm run test:reminders`
- `npm run test:autopilot`

---

## Troubleshooting & Verification Notes

- **Database Connection Fallback**: When `MONGODB_URI` is unset or unreachable, `config/db.js` attempts `MONGODB_LOCAL_URI` (`mongodb://127.0.0.1:27017/campusflow` by default) before exiting.
- **CORS Origins for FE & CE1**: Set `CLIENT_URL=http://localhost:5173,http://localhost:5500` in `.env` when testing both the React (`FE/`) and vanilla (`CE1/`) clients against `CE2/`.
- **Graceful Optional Services**: Startup validation in `config/envValidator.js` warns rather than failing if optional `SMTP_*`, `GOOGLE_CLIENT_ID`, or `GEMINI_API_KEY` values are omitted during local development.

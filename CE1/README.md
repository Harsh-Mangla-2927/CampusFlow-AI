# CampusFlow AI — CE1 (Vanilla HTML, CSS & JavaScript Frontend)

> **Important Note:** The original pre-React CE1 source files were unavailable in Git history (repository history starts at commit `c7436fc` with React + Vite). **This `CE1/` directory is a separate recreated vanilla HTML5, CSS3, and JavaScript implementation** built around CampusFlow AI's core functionality and connected directly to the existing Express + MongoDB backend API in `../CE2/`. It uses **zero** React, JSX, Vite, or external frontend libraries.

---

## Structure

```text
CE1/
├── index.html          # Landing page & backend health status check
├── login.html          # University email sign-in + 6-digit OTP verification
├── register.html       # Student registration + OTP verification
├── dashboard.html      # Academic health, 48h conflicts, focus queue & attendance snapshot
├── subjects.html       # Subject CRUD management
├── tasks.html          # Task backlog with automatic Priority Engine scoring
├── attendance.html     # Attendly attendance summary, quick-mark & bunk calculator
├── exams.html          # Exam scheduler & Study Plan generator
├── profile.html        # Student profile editor & backend API URL settings
├── css/
│   └── styles.css      # Editorial dark & vermilion CSS3 stylesheet
├── js/
│   ├── config.js       # API base URL & localStorage session helpers
│   ├── api.js          # Native fetch() REST client for CE2 endpoints
│   ├── ui.js           # Shared sidebar/topbar renderer, XSS escaping, toasts & auth guard
│   ├── auth.js         # Login, Registration & Email OTP workflow
│   ├── dashboard.js    # Dashboard metrics & intelligence rendering
│   ├── subjects.js     # Subjects CRUD logic
│   ├── tasks.js        # Tasks CRUD & priority badge rendering
│   ├── attendance.js   # Attendance summary, quick-mark & calculator logic
│   ├── exams.js        # Exams & Study Plan CRUD logic
│   └── profile.js      # Profile update & API endpoint settings
├── assets/
│   ├── favicon.svg
│   └── hero-portal.jpg
├── serve.js            # Zero-dependency Node.js static file server (port 5500)
└── package.json
```

---

## Setup & Running Locally

### 1. Start the Backend (`CE2/`)
Ensure the `CE2/` Express + MongoDB backend is running on `http://localhost:8000` (see `../CE2/README.md`).

### 2. Start `CE1`
From the `CE1/` directory:

```bash
npm start
```

This starts a zero-dependency Node static server at `http://localhost:5500` (no `npm install` required).

You can override the port with `PORT=5501 npm start`, or update the backend API URL inside **Profile & API** (`profile.html`) if your backend runs on a non-default URL.

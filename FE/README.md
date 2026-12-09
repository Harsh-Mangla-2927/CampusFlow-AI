# CampusFlow AI — FE (React + Vite Frontend)

This directory contains the production **CampusFlow AI** React 18 + Vite single-page application frontend.

---

## Structure

```text
FE/
├── index.html              # Vite application entry HTML
├── vite.config.js          # Vite dev server & /api, /uploads proxy to CE2 (localhost:8000)
├── package.json            # React dependencies & build scripts
├── .env.example            # Frontend environment template
├── public/                 # Static images and SVG favicon
└── src/
    ├── main.jsx            # React root + GoogleOAuthProvider + ToastProvider + ErrorBoundary
    ├── App.jsx             # Client-side routing, auth state, and ChatWidget integration
    ├── index.css           # Unified CampusFlow AI design system stylesheet
    ├── components/         # Reusable UI components (Sidebar, Topbar, ChatWidget, AutopilotImportModal, OnboardingModal, OtpVerificationForm, LogoutModal, Toast, SharedComponents)
    ├── pages/              # Route pages (Landing, Login, Register, ForgotPassword, ResetPassword, Dashboard, Subjects, Tasks, Exams, AcademicRecords, Attendance, StudyPlanner, Analytics, Recommendations, Profile, Contact, NotFound)
    ├── services/api.js     # Centralized REST API client
    └── utils/helpers.js    # Date formatting, cohort filtering, and session matching helpers
```

---

## Setup & Running Locally

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
```bash
cp .env.example .env
```
- `VITE_API_URL=/api` (uses Vite dev proxy to `http://localhost:8000` by default)
- `VITE_ALLOWED_EMAIL_DOMAINS=chitkara.edu.in,chitkara.ac.in,campusflow.ai`
- `VITE_GOOGLE_CLIENT_ID=` (optional, required for Google Sign-In)

### 3. Run Development Server & Build
```bash
# Start Vite dev server on http://localhost:5173
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

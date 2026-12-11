import React from 'react';
import { ArrowLeft, Home, Compass, BookOpen, Layers, MessageSquare } from 'lucide-react';

export default function NotFoundPage({ onGoLanding, onGoDashboard, onNavigate, user }) {
  return (
    <div className="notfound-shell">
      <div className="notfound-glow" aria-hidden="true" />
      
      <div className="notfound-content">
        <div className="notfound-badge">
          <span>Error 404 · Unmapped Route</span>
        </div>

        <h1 className="notfound-code">404</h1>

        <h2 className="notfound-title">Page Not Found</h2>

        <p className="notfound-desc">
          The requested URL path was not found on this academic workspace.
          Please check the address or return to your prioritized study dashboard.
        </p>

        <div className="notfound-actions">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={onGoLanding}
            id="btn-404-home"
            aria-label="Return to CampusFlow AI home page"
            title="Back to home page"
          >
            <Home size={16} style={{ marginRight: 8 }} aria-hidden="true" />
            Back to Home
          </button>

          {user && onGoDashboard ? (
            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={onGoDashboard}
              id="btn-404-dashboard"
              aria-label="Open academic dashboard"
              title="Open your dashboard"
            >
              <Compass size={16} style={{ marginRight: 8 }} aria-hidden="true" />
              Open Dashboard
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={() => {
                window.location.href = '/contact';
              }}
              id="btn-404-contact"
              aria-label="Contact CampusFlow AI support"
              title="Open support contact form"
            >
              <MessageSquare size={16} style={{ marginRight: 8 }} aria-hidden="true" />
              Contact Support
            </button>
          )}
        </div>

        {user && onNavigate ? (
          <div className="notfound-quicklinks">
            <span className="quicklinks-label">Quick Navigation:</span>
            <div className="quicklinks-row">
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="quicklink-btn"
                aria-label="Go to Tasks page"
                title="Open Tasks page"
              >
                <Layers size={13} style={{ marginRight: 4 }} aria-hidden="true" /> Tasks
              </button>
              <button
                type="button"
                onClick={() => onNavigate('records')}
                className="quicklink-btn"
                aria-label="Go to Academic Records page"
                title="Open Academic Records page"
              >
                <BookOpen size={13} style={{ marginRight: 4 }} aria-hidden="true" /> Academic Records
              </button>
              <button
                type="button"
                onClick={() => onNavigate('exams')}
                className="quicklink-btn"
                aria-label="Go to Exams page"
                title="Open Exams page"
              >
                <Compass size={13} style={{ marginRight: 4 }} aria-hidden="true" /> Exams
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

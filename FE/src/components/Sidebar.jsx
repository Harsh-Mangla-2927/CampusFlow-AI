import React, { useState, useRef } from 'react';
import {
  LayoutDashboard, BookOpen, CheckSquare, FileText,
  ClipboardList, Calendar, BarChart2, Zap, User, LogOut,
  GraduationCap, Sparkles, MessageSquare,
} from 'lucide-react';
import LogoutModal from './LogoutModal';

const NAV_SECTIONS = [
  {
    label: 'Overview',
    items: [{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard }],
  },
  {
    label: 'Academic',
    items: [
      { id: 'subjects',   label: 'Subjects',   icon: BookOpen },
      { id: 'tasks',      label: 'Tasks',       icon: CheckSquare },
      { id: 'exams',      label: 'Exams',       icon: FileText },
      { id: 'records',    label: 'Academic Records', icon: GraduationCap },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { id: 'planner',         label: 'Study Planner',    icon: Calendar },
      { id: 'analytics',       label: 'Analytics',        icon: BarChart2 },
      { id: 'recommendations', label: 'Recommendations',  icon: Zap },
    ],
  },
  {
    label: 'Account',
    items: [{ id: 'profile', label: 'Profile', icon: User }],
  },
];

/**
 * Primary application sidebar providing section navigation, AI Assistant toggle,
 * user profile shortcut, setup tutorial trigger, and logout confirmation dialog.
 *
 * @param {Object} props
 * @param {string} props.activePage - Currently active workspace route key.
 * @param {(pageId: string) => void} props.onNavigate - Route navigation callback.
 * @param {Object|null} props.user - Authenticated user profile object.
 * @param {() => void} props.onLogout - Callback invoked once logout is confirmed.
 * @param {boolean} props.mobileOpen - Whether the mobile drawer is currently visible.
 * @param {() => void} [props.onMobileClose] - Closes the mobile navigation drawer.
 * @param {() => void} [props.onOpenTutorial] - Opens the workspace onboarding tutorial.
 * @param {boolean} [props.chatOpen=false] - Whether the AI Assistant panel is expanded.
 * @param {() => void} [props.onToggleChat] - Toggles the AI Assistant drawer.
 * @param {boolean} [props.aiConfigured=false] - Indicates whether Gemini AI chat is configured.
 * @returns {JSX.Element}
 */
function Sidebar({
  activePage,
  onNavigate,
  user,
  onLogout,
  mobileOpen,
  onMobileClose,
  onOpenTutorial,
  chatOpen = false,
  onToggleChat,
  aiConfigured = false,
}) {
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const logoutBtnRef = useRef(null);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onMobileClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen, onMobileClose]);

  /** Closes the confirmation dialog and delegates session sign-out. */
  const confirmLogout = () => {
    setShowLogoutModal(false);
    onLogout();
  };

  const avatarUrl = user?.profilePicture
    ? (user.profilePicture.startsWith('http') || user.profilePicture.startsWith('data:')
        ? user.profilePicture
        : user.profilePicture)
    : null;

  return (
    <>
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="sidebar-overlay"
          onClick={onMobileClose}
          role="presentation"
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar${mobileOpen ? ' mobile-open' : ''}`}
        role="navigation"
        aria-label="Main navigation"
      >
        {/* Brand */}
        <div className="sidebar-brand">
          <div className="sidebar-brand-mark">
            <img src="/favicon.svg" alt="CampusFlow AI" className="sidebar-brand-logo-img" />
            <div className="sidebar-brand-name">CampusFlow</div>
          </div>
          <div className="sidebar-brand-tagline">Academic Intelligence Platform</div>
        </div>

        {/* Nav */}
        <nav className="sidebar-nav" aria-label="Page navigation">
          {NAV_SECTIONS.map((section) => (
            <div key={section.label}>
              <div className="sidebar-section-label">{section.label}</div>
              {section.items.map(({ id, label, icon: Icon }) => {
                const isItemActive = activePage === id || (id === 'records' && activePage === 'attendance');
                return (
                  <button
                    key={id}
                    className={`sidebar-item${isItemActive ? ' active' : ''}`}
                    onClick={() => { onNavigate(id); onMobileClose?.(); }}
                    id={`nav-${id}`}
                    aria-current={isItemActive ? 'page' : undefined}
                    aria-label={label}
                  >
                    <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
              {section.label === 'Intelligence' && onToggleChat && (
                <button
                  type="button"
                  className={`sidebar-item${chatOpen ? ' active' : ''}`}
                  onClick={() => { onToggleChat(); onMobileClose?.(); }}
                  id="nav-ai-assistant"
                  aria-expanded={chatOpen}
                  aria-controls="campusflow-chat-panel"
                  aria-label="AI Assistant"
                >
                  <MessageSquare size={14} strokeWidth={1.8} aria-hidden="true" />
                  <span>AI Assistant</span>
                  {aiConfigured && (
                    <span
                      title="AI Assistant Online"
                      aria-label="AI Assistant Online"
                      style={{
                        marginLeft: 'auto',
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: 'var(--success, #10B981)',
                        boxShadow: '0 0 6px rgba(16, 185, 129, 0.5)',
                        flexShrink: 0,
                      }}
                    />
                  )}
                </button>
              )}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className="sidebar-footer">
          {user && (
            <div
              className="sidebar-user"
              onClick={() => { onNavigate('profile'); onMobileClose?.(); }}
              role="button"
              tabIndex={0}
              aria-label={`View profile for ${user.name || 'Account'}`}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { onNavigate('profile'); onMobileClose?.(); } }}
              title="View Profile Settings"
              style={{ cursor: 'pointer' }}
            >
              <div className="sidebar-user-avatar" aria-hidden="true" style={{ overflow: 'hidden' }}>
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                ) : (
                  user.name?.charAt(0).toUpperCase() || 'U'
                )}
              </div>
              <div className="sidebar-user-info">
                <div className="sidebar-user-name">{user.name}</div>
                <div className="sidebar-user-meta" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                  {user.course ? `${user.course} · Sem ${user.semester}` : user.email}
                </div>
              </div>
            </div>
          )}
          {onOpenTutorial && (
            <button
              type="button"
              className="btn btn-ghost w-full btn-sm"
              onClick={() => { onOpenTutorial(); onMobileClose?.(); }}
              id="btn-sidebar-setup-guide"
              aria-label="Launch Workspace Setup Tutorial"
              style={{ justifyContent: 'flex-start', gap: 'var(--s3)', color: 'var(--fg-muted)', marginBottom: 2 }}
              title="Launch the Workspace Setup Tutorial"
            >
              <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" style={{ color: 'var(--accent)' }} />
              Setup Guide
            </button>
          )}
          <button
            ref={logoutBtnRef}
            type="button"
            className="btn btn-ghost w-full btn-sm"
            onClick={() => setShowLogoutModal(true)}
            id="btn-sidebar-logout"
            aria-label="Sign out of CampusFlow"
            style={{ justifyContent: 'flex-start', gap: 'var(--s3)', color: 'var(--fg-faint)' }}
            onMouseEnter={e => e.currentTarget.style.color = 'var(--danger)'}
            onMouseLeave={e => e.currentTarget.style.color = 'var(--fg-faint)'}
          >
            <LogOut size={13} strokeWidth={1.8} aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </aside>

      <LogoutModal
        isOpen={showLogoutModal}
        onClose={() => setShowLogoutModal(false)}
        onConfirm={confirmLogout}
        triggerRef={logoutBtnRef}
      />
    </>
  );
}

export default Sidebar;


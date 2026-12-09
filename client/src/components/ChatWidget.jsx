import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Send,
  RotateCcw,
  Sparkles,
  ArrowUpRight,
  AlertTriangle,
} from 'lucide-react';
import { chatAPI } from '../services/api';
import './ChatWidget.css';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_PERSISTED_MESSAGES = 50;

const STUDENT_PROMPTS = [
  "What's my academic health and top priorities today?",
  'Check my attendance & classes I can miss safely',
  'Do I have any 48-hour deadline conflicts?',
  'Create a high-priority assignment task for tomorrow',
];

const GUEST_PROMPTS = [
  'How does the Priority Engine score tasks?',
  "How does Attendly's 75% recovery rule work?",
  'Which university email domains can register?',
  'Help me sign in or create an account',
];

function getStorageKey(user) {
  const uid = user?._id || user?.id;
  return uid ? `cf_chat_history_${uid}` : 'cf_chat_history_guest';
}

function loadHistory(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.messages) ? parsed.messages : [];
  } catch {
    return [];
  }
}

function saveHistory(storageKey, messages) {
  try {
    const trimmed = messages.slice(-MAX_PERSISTED_MESSAGES);
    localStorage.setItem(storageKey, JSON.stringify({ messages: trimmed, updatedAt: Date.now() }));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function formatTime(isoOrMs) {
  try {
    const d = new Date(isoOrMs);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function isSafeInternalPath(href) {
  return typeof href === 'string' && href.startsWith('/') && !href.startsWith('//');
}

function isSafeExternalUrl(href) {
  if (typeof href !== 'string') return false;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Renders inline markdown tokens (**bold**, `code`, [label](url)) without HTML injection.
 */
function renderInlineTokens(text, onNavigatePath, keyPrefix) {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  const parts = String(text || '').split(tokenRegex);

  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={key} className="cf-md-code">{part.slice(1, -1)}</code>;
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeInternalPath(href)) {
        return (
          <button
            key={key}
            type="button"
            className="cf-md-link"
            onClick={() => onNavigatePath(href)}
          >
            {label}
          </button>
        );
      }
      if (isSafeExternalUrl(href)) {
        return (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="cf-md-link"
          >
            {label}
          </a>
        );
      }
      return <span key={key}>{label}</span>;
    }
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

/**
 * Safe lightweight Markdown renderer supporting paragraphs, headings, lists, and code blocks.
 */
function MarkdownContent({ text, onNavigatePath }) {
  const blocks = String(text || '').split(/(```[\s\S]*?```)/g);
  const elements = [];

  blocks.forEach((block, bIdx) => {
    if (!block) return;

    if (block.startsWith('```') && block.endsWith('```')) {
      const inner = block.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\r?\n/, '');
      elements.push(
        <pre key={`pre-${bIdx}`} className="cf-md-pre">
          <code>{inner}</code>
        </pre>
      );
      return;
    }

    const lines = block.split(/\r?\n/);
    let listItems = [];
    let listType = null;

    const flushList = (keySuffix) => {
      if (listItems.length === 0) return;
      const ListTag = listType === 'ol' ? 'ol' : 'ul';
      elements.push(
        <ListTag key={`list-${bIdx}-${keySuffix}`}>
          {listItems.map((item, iIdx) => (
            <li key={`li-${bIdx}-${keySuffix}-${iIdx}`}>
              {renderInlineTokens(item, onNavigatePath, `li-${bIdx}-${keySuffix}-${iIdx}`)}
            </li>
          ))}
        </ListTag>
      );
      listItems = [];
      listType = null;
    };

    lines.forEach((rawLine, lIdx) => {
      const line = rawLine.trim();
      if (!line) {
        flushList(lIdx);
        return;
      }

      const ulMatch = line.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        if (listType && listType !== 'ul') flushList(lIdx);
        listType = 'ul';
        listItems.push(ulMatch[1]);
        return;
      }

      const olMatch = line.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (listType && listType !== 'ol') flushList(lIdx);
        listType = 'ol';
        listItems.push(olMatch[1]);
        return;
      }

      flushList(lIdx);

      const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch) {
        elements.push(
          <p key={`h-${bIdx}-${lIdx}`}>
            <strong>{renderInlineTokens(headingMatch[1], onNavigatePath, `h-${bIdx}-${lIdx}`)}</strong>
          </p>
        );
        return;
      }

      elements.push(
        <p key={`p-${bIdx}-${lIdx}`}>
          {renderInlineTokens(line, onNavigatePath, `p-${bIdx}-${lIdx}`)}
        </p>
      );
    });

    flushList('end');
  });

  return <div className="cf-md">{elements}</div>;
}

export default function ChatWidget({
  user,
  view,
  activePage,
  onNavigate,
  isOpen = false,
  onClose,
  onStatusChange,
}) {
  const storageKey = getStorageKey(user);
  const [messages, setMessages] = useState(() => loadHistory(storageKey));
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorState, setErrorState] = useState(null);
  const [serviceStatus, setServiceStatus] = useState('checking'); // 'online' | 'unconfigured' | 'offline' | 'checking'

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  // Reload user-scoped history whenever auth account changes
  useEffect(() => {
    setMessages(loadHistory(storageKey));
    setErrorState(null);
  }, [storageKey]);

  // Persist history to localStorage
  useEffect(() => {
    saveHistory(storageKey, messages);
  }, [storageKey, messages]);

  // Auto-scroll to latest message or indicator
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isLoading, errorState, isOpen]);

  // Check backend AI status on open
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    chatAPI.getStatus()
      .then((res) => {
        if (!active) return;
        const configured = Boolean(res?.data?.configured);
        setServiceStatus(configured ? 'online' : 'unconfigured');
        onStatusChange?.(configured);
      })
      .catch(() => {
        if (!active) return;
        setServiceStatus('offline');
        onStatusChange?.(false);
      });
    return () => { active = false; };
  }, [isOpen, onStatusChange]);

  // Keyboard Escape closes panel and restores focus to sidebar trigger
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
        setTimeout(() => document.getElementById('nav-ai-assistant')?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => textareaRef.current?.focus(), 80);
    }
  }, [isOpen]);

  const adjustTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, []);

  const handleNavigateTarget = useCallback((target) => {
    if (!target) return;
    const clean = String(target).replace(/^\/+/, '').toLowerCase();
    const mapPathToKey = {
      '': 'landing',
      'academic-records': 'records',
      'study-planner': 'planner',
      'attendance': 'records',
      'attendly': 'records',
    };
    const resolved = mapPathToKey[clean] !== undefined ? mapPathToKey[clean] : clean;
    onNavigate?.(resolved);
    if (window.innerWidth <= 768) {
      onClose?.();
    }
  }, [onNavigate, onClose]);

  const currentContextLabel = view === 'app' ? activePage : view;

  const dispatchChatRequest = useCallback(async ({ conversation, confirmedAction = null }) => {
    setIsLoading(true);
    setErrorState(null);

    try {
      const payload = confirmedAction
        ? { confirmedAction, currentPage: currentContextLabel }
        : {
            messages: conversation.map((m) => ({ role: m.role, content: m.content })),
            currentPage: currentContextLabel,
          };

      const res = await chatAPI.send(payload);
      const data = res?.data || {};

      setServiceStatus('online');
      onStatusChange?.(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `ast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          content: data.reply || 'Done.',
          createdAt: Date.now(),
          suggestedPages: Array.isArray(data.suggestedPages) ? data.suggestedPages : [],
          pendingConfirmation: data.pendingConfirmation || null,
          confirmationResolved: false,
        },
      ]);
    } catch (err) {
      const errCode = err?.data?.code;
      if (errCode === 'AI_NOT_CONFIGURED' || errCode === 'AI_INVALID_KEY') {
        setServiceStatus('unconfigured');
        onStatusChange?.(false);
      } else if (err?.status === 0) {
        setServiceStatus('offline');
        onStatusChange?.(false);
      }
      setErrorState({
        message: err?.message || 'Unable to reach CampusFlow AI Assistant right now.',
        retryPayload: { conversation, confirmedAction },
      });
    } finally {
      setIsLoading(false);
    }
  }, [currentContextLabel, onStatusChange]);

  const handleSend = useCallback(async (overrideText) => {
    const trimmed = (typeof overrideText === 'string' ? overrideText : input).trim();
    if (!trimmed || isLoading || trimmed.length > MAX_MESSAGE_LENGTH) return;

    const userMsg = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: trimmed,
      createdAt: Date.now(),
    };

    const nextConversation = [...messages, userMsg];
    setMessages(nextConversation);
    if (typeof overrideText !== 'string') {
      setInput('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }

    await dispatchChatRequest({ conversation: nextConversation });
  }, [input, isLoading, messages, dispatchChatRequest]);

  const handleConfirmAction = useCallback(async (messageId, confirmedAction) => {
    if (isLoading) return;
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, confirmationResolved: 'confirmed' } : m))
    );
    await dispatchChatRequest({ conversation: messages, confirmedAction });
  }, [isLoading, messages, dispatchChatRequest]);

  const handleCancelConfirmation = useCallback((messageId) => {
    setMessages((prev) => [
      ...prev.map((m) => (m.id === messageId ? { ...m, confirmationResolved: 'cancelled' } : m)),
      {
        id: `ast-cancel-${Date.now()}`,
        role: 'assistant',
        content: 'Deletion cancelled. No changes were made.',
        createdAt: Date.now(),
      },
    ]);
  }, []);

  const handleClearChat = useCallback(() => {
    setMessages([]);
    setErrorState(null);
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
  }, [storageKey]);

  const handleRetry = useCallback(() => {
    if (!errorState?.retryPayload || isLoading) return;
    dispatchChatRequest(errorState.retryPayload);
  }, [errorState, isLoading, dispatchChatRequest]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const prompts = user ? STUDENT_PROMPTS : GUEST_PROMPTS;
  const trimmedLen = input.trim().length;
  const isOverLimit = input.length > MAX_MESSAGE_LENGTH;

  const statusMeta = {
    online:       { label: 'Online',       dotClass: '' },
    checking:     { label: 'Connecting',   dotClass: 'is-warning' },
    unconfigured: { label: 'Setup Needed', dotClass: 'is-warning' },
    offline:      { label: 'Offline',      dotClass: 'is-offline' },
  }[serviceStatus] || { label: 'Online', dotClass: '' };

  return (
    <div className="cf-chat-root">
      {/* Chat Panel */}
      <section
        id="campusflow-chat-panel"
        className={`cf-chat-panel${isOpen ? ' is-open' : ''}`}
        role="dialog"
        aria-label="CampusFlow AI Assistant"
        aria-hidden={!isOpen}
      >
        {/* Header */}
        <header className="cf-chat-header">
          <div className="cf-chat-header-id">
            <div className="cf-chat-badge" aria-hidden="true">
              <Sparkles size={15} strokeWidth={2} />
            </div>
            <div className="cf-chat-title-wrap">
              <div className="cf-chat-title">CampusFlow AI</div>
              <div className="cf-chat-status">
                <span className={`cf-chat-status-dot ${statusMeta.dotClass}`} aria-hidden="true" />
                <span>{statusMeta.label}</span>
              </div>
            </div>
          </div>

          <div className="cf-chat-header-actions">
            <button
              type="button"
              className="cf-chat-icon-btn"
              onClick={handleClearChat}
              disabled={messages.length === 0 && !errorState}
              title="Start a new chat"
              aria-label="New chat"
            >
              <RotateCcw size={12} />
              <span>New</span>
            </button>
            <button
              type="button"
              className="cf-chat-icon-btn"
              onClick={() => onClose?.()}
              title="Close assistant (Esc)"
              aria-label="Close chat panel"
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Scrollable Message Area */}
        <div className="cf-chat-messages" role="log" aria-live="polite">
          {messages.length === 0 ? (
            <div className="cf-chat-empty">
              <div className="cf-chat-welcome-card">
                <div className="cf-chat-welcome-kicker">
                  {user ? `Academic Intelligence // ${user.name?.split(' ')[0] || 'Student'}` : 'Academic Assistant // Guest'}
                </div>
                <p className="cf-chat-welcome-text">
                  {user
                    ? 'Ask about your academic health, attendance buffers, priority tasks, 48-hour conflicts, or create tasks directly.'
                    : 'Ask how CampusFlow AI calculates priority scores, tracks 75% attendance thresholds, or how to get started.'}
                </p>
              </div>

              <div className="cf-chat-prompts-label">Suggested Prompts</div>
              <div className="cf-chat-prompts">
                {prompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="cf-chat-prompt-chip"
                    onClick={() => handleSend(prompt)}
                    disabled={isLoading}
                  >
                    <span>{prompt}</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div key={msg.id} className={`cf-chat-msg ${isUser ? 'is-user' : 'is-assistant'}`}>
                  <div className="cf-chat-bubble">
                    {isUser ? (
                      <div style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</div>
                    ) : (
                      <MarkdownContent text={msg.content} onNavigatePath={handleNavigateTarget} />
                    )}

                    {/* Navigation chips */}
                    {!isUser && Array.isArray(msg.suggestedPages) && msg.suggestedPages.length > 0 && (
                      <div className="cf-chat-nav-chips">
                        {msg.suggestedPages.map((p) => (
                          <button
                            key={`${msg.id}-${p.page}`}
                            type="button"
                            className="cf-chat-nav-chip"
                            onClick={() => handleNavigateTarget(p.page)}
                          >
                            <span>{p.reason || `Open ${p.label}`}</span>
                            <ArrowUpRight size={12} aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Destructive confirmation card */}
                    {!isUser && msg.pendingConfirmation && !msg.confirmationResolved && (
                      <div className="cf-chat-confirm-card">
                        <div className="cf-chat-confirm-title">Confirm Action</div>
                        <div className="cf-chat-confirm-desc">
                          Permanently delete task <strong>"{msg.pendingConfirmation.title}"</strong>?
                        </div>
                        <div className="cf-chat-confirm-actions">
                          <button
                            type="button"
                            className="cf-chat-confirm-btn is-danger"
                            disabled={isLoading}
                            onClick={() => handleConfirmAction(msg.id, msg.pendingConfirmation)}
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            className="cf-chat-confirm-btn is-cancel"
                            disabled={isLoading}
                            onClick={() => handleCancelConfirmation(msg.id)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="cf-chat-time">{formatTime(msg.createdAt)}</div>
                </div>
              );
            })
          )}

          {isLoading && (
            <div className="cf-chat-typing" aria-label="Assistant is typing">
              <div className="cf-chat-typing-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <span className="cf-chat-typing-label">Thinking</span>
            </div>
          )}

          {errorState && (
            <div className="cf-chat-error" role="alert">
              <div className="cf-chat-error-body">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{errorState.message}</span>
              </div>
              <button type="button" className="cf-chat-retry-btn" onClick={handleRetry} disabled={isLoading}>
                Retry
              </button>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Composer */}
        <div className="cf-chat-composer">
          <div className="cf-chat-input-row">
            <textarea
              ref={textareaRef}
              className="cf-chat-textarea"
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                adjustTextareaHeight();
              }}
              onKeyDown={handleKeyDown}
              placeholder={user ? 'Ask about attendance, tasks, conflicts...' : 'Ask about CampusFlow AI...'}
              aria-label="Message CampusFlow AI Assistant"
              maxLength={MAX_MESSAGE_LENGTH + 200}
            />
            <button
              type="button"
              className="cf-chat-send-btn"
              onClick={() => handleSend()}
              disabled={isLoading || trimmedLen === 0 || isOverLimit}
              aria-label="Send message"
              title="Send (Enter)"
            >
              <Send size={15} strokeWidth={2} />
            </button>
          </div>
          <div className="cf-chat-hint">
            <span>Enter to send · Shift+Enter newline</span>
            {input.length > 1400 && (
              <span className={isOverLimit ? 'is-limit' : ''}>
                {input.length}/{MAX_MESSAGE_LENGTH}
              </span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { API_BASE } from "../api";
import { claimTypeLabel, formatTimestamp } from "../claimCopy";
import { ACTION_TEMPLATES, notificationCopy } from "../notificationCopy";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "action", label: "Action needed" },
];

export default function Inbox({ policy, onBack, onTrackClaim }) {
  const [state, setState] = useState({
    state: "loading",
    notifications: [],
    unread: 0,
    error: "",
  });
  const [filter, setFilter] = useState("all");
  const [action, setAction] = useState({ busy: false, error: "" });

  const load = useCallback(
    async (signal) => {
      setState((current) => ({ ...current, state: "loading", error: "" }));
      try {
        const query = new URLSearchParams({ policy_no: policy.policy_no });
        const response = await fetch(
          `${API_BASE}/api/customer/notifications?${query}`,
          { signal }
        );

        let body = {};
        try {
          body = await response.json();
        } catch {
          body = {};
        }

        if (!response.ok) {
          throw new Error(
            typeof body.detail === "string"
              ? body.detail
              : "We couldn't load your messages."
          );
        }

        setState({
          state: "ready",
          notifications: body.notifications || [],
          unread: body.unread_count || 0,
          error: "",
        });
      } catch (error) {
        if (error.name === "AbortError") return;
        setState({
          state: "error",
          notifications: [],
          unread: 0,
          error: "We couldn't load your messages. Please try again.",
        });
      }
    },
    [policy.policy_no]
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function markOneRead(notification) {
    if (notification.read) return;

    // Mark it read immediately so the screen does not lag behind the click,
    // then persist in the background. A failed write simply leaves it unread
    // the next time the inbox loads.
    setState((current) => ({
      ...current,
      notifications: current.notifications.map((item) =>
        item.id === notification.id ? { ...item, read: true } : item
      ),
      unread: Math.max(0, current.unread - 1),
    }));

    try {
      await fetch(
        `${API_BASE}/api/customer/notifications/${notification.id}/read`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ policy_no: policy.policy_no }),
        }
      );
    } catch {
      // Read state is best effort; the claim itself is unchanged.
    }
  }

  function openNotification(notification) {
    markOneRead(notification);
    onTrackClaim(notification.claim_id);
  }

  async function markAllRead() {
    if (state.unread === 0) return;
    const previous = state.notifications;
    setAction({ busy: true, error: "" });
    setState((current) => ({
      ...current,
      notifications: current.notifications.map((item) => ({
        ...item,
        read: true,
      })),
      unread: 0,
    }));

    try {
      const response = await fetch(
        `${API_BASE}/api/customer/notifications/read-all`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ policy_no: policy.policy_no }),
        }
      );
      if (!response.ok) throw new Error("We couldn't update your messages.");
      setAction({ busy: false, error: "" });
    } catch (error) {
      setState((current) => ({
        ...current,
        notifications: previous,
        unread: previous.filter((item) => !item.read).length,
      }));
      setAction({
        busy: false,
        error: error.message || "We couldn't update your messages.",
      });
    }
  }

  const actionCount = state.notifications.filter((item) =>
    ACTION_TEMPLATES.has(item.template)
  ).length;
  const visible = state.notifications.filter((item) => {
    if (filter === "unread") return !item.read;
    if (filter === "action") return ACTION_TEMPLATES.has(item.template);
    return true;
  });

  const counts = {
    all: state.notifications.length,
    unread: state.unread,
    action: actionCount,
  };

  return (
    <>
      <header className="topbar">
        <div>
          <span className="brand">
            <span className="brand-logo">
              <img src="/acko-logo.svg" alt="ACKO" />
            </span>
            <span>ClaimDesk</span>
          </span>
        </div>
        <button type="button" className="link-button" onClick={onBack}>
          Back to my claims
        </button>
      </header>

      <section className="inbox-shell">
        <div className="inbox-head">
          <div>
            <p className="eyebrow">Updates</p>
            <h1>Your inbox</h1>
            <p className="lede">
              Every message we've sent about your claims, in one place.
            </p>
          </div>
          <div className="inbox-head-side">
            <span className="count-pill" aria-live="polite">
              {state.unread} unread
            </span>
            <button
              type="button"
              className="secondary"
              onClick={markAllRead}
              disabled={state.unread === 0 || action.busy}
            >
              {action.busy ? "Updating…" : "Mark all as read"}
            </button>
          </div>
        </div>

        <div className="inbox-filters" role="group" aria-label="Filter messages">
          {FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`inbox-filter${filter === option.value ? " current" : ""}`}
              aria-pressed={filter === option.value}
              onClick={() => setFilter(option.value)}
            >
              {option.label}
              <span className="inbox-filter-count">{counts[option.value]}</span>
            </button>
          ))}
        </div>

        {action.error && (
          <p className="error" role="alert">
            {action.error}
          </p>
        )}

        {state.state === "loading" ? (
          <p className="muted">Loading your messages…</p>
        ) : state.state === "error" ? (
          <div className="empty inbox-empty">
            <strong>We couldn't load your messages</strong>
            <p>{state.error}</p>
            <button
              type="button"
              className="primary"
              onClick={() => load(undefined)}
            >
              Try again
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="empty inbox-empty">
            <strong>
              {filter === "unread"
                ? "You're all caught up"
                : filter === "action"
                ? "Nothing needs your attention"
                : "No messages yet"}
            </strong>
            <p>
              {filter === "all"
                ? "Updates about your claims will appear here."
                : "New updates will show up here."}
            </p>
          </div>
        ) : (
          <ul className="inbox-list">
            {visible.map((notification) => {
              const copy = notificationCopy(notification.template);
              return (
                <li
                  key={notification.id}
                  className={`inbox-item ${copy.tone}${
                    notification.read ? "" : " unread"
                  }`}
                >
                  <button
                    type="button"
                    className="inbox-open"
                    onClick={() => openNotification(notification)}
                  >
                    <span className="inbox-mark" aria-hidden="true" />
                    <span className="inbox-copy">
                      <span className="inbox-title-row">
                        <strong>{copy.title}</strong>
                        {!notification.read && (
                          <span className="inbox-new">New</span>
                        )}
                      </span>
                      <span className="inbox-message">
                        {notification.message}
                      </span>
                      <span className="inbox-meta">
                        Claim {notification.claim_id} ·{" "}
                        {claimTypeLabel(notification.claim_type)} ·{" "}
                        {formatTimestamp(notification.at)}
                      </span>
                    </span>
                    <span className="inbox-arrow" aria-hidden="true">
                      →
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

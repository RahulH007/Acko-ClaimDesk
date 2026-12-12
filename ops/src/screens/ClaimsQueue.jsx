import { useEffect, useMemo, useState } from "react";
import { API_BASE } from "../api";
import {
  NEEDS_ACTION_STATUSES,
  claimTypeLabel,
  flagLabel,
  formatDate,
  formatHours,
  formatInr,
  payoutOf,
  statusCopy,
} from "../opsCopy";

export const QUEUE_SEARCH_KEY = "claimdesk.ops.queueSearch";

const SORT_OPTIONS = [
  { value: "oldest", label: "Oldest waiting first" },
  { value: "newest", label: "Newest waiting first" },
  { value: "payout_high", label: "Payout: high to low" },
  { value: "payout_low", label: "Payout: low to high" },
];

function isOverdue(claim) {
  return (
    NEEDS_ACTION_STATUSES.includes(claim.status) &&
    typeof claim.hours_in_status === "number" &&
    claim.hours_in_status > 48
  );
}

function compareBy(sort) {
  return (left, right) => {
    if (sort === "payout_high" || sort === "payout_low") {
      const leftPayout = payoutOf(left);
      const rightPayout = payoutOf(right);
      if (leftPayout === null) return 1;
      if (rightPayout === null) return -1;
      const diff = leftPayout - rightPayout;
      return sort === "payout_high" ? -diff : diff;
    }

    const leftHours = left.hours_in_status;
    const rightHours = right.hours_in_status;
    if (leftHours === null || leftHours === undefined) return 1;
    if (rightHours === null || rightHours === undefined) return -1;
    const diff = leftHours - rightHours;
    return sort === "oldest" ? -diff : diff;
  };
}

export default function ClaimsQueue({ onOpenClaim }) {
  const [data, setData] = useState({
    state: "loading",
    claims: [],
    error: "",
    syncedAt: "",
  });
  // Filters live in the URL (e.g. /?status=MANUAL_REVIEW&sort=payout_high), so
  // they survive a refresh and coming back from a claim.
  const initial = new URLSearchParams(window.location.search);
  const [status, setStatus] = useState(() => initial.get("status") || "all");
  const [flag, setFlag] = useState(() => initial.get("flag") || "all");
  const [needsAction, setNeedsAction] = useState(() => initial.get("needs") === "1");
  const [sort, setSort] = useState(() =>
    SORT_OPTIONS.some((option) => option.value === initial.get("sort"))
      ? initial.get("sort")
      : "oldest"
  );
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams();
    if (needsAction) params.set("needs", "1");
    if (status !== "all") params.set("status", status);
    if (flag !== "all") params.set("flag", flag);
    if (sort !== "oldest") params.set("sort", sort);
    const search = params.toString() ? `?${params}` : "";
    window.sessionStorage.setItem(QUEUE_SEARCH_KEY, search);
    if (
      window.location.pathname === "/" &&
      window.location.search !== search
    ) {
      window.history.replaceState(null, "", `/${search}`);
    }
  }, [needsAction, status, flag, sort]);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setData((current) => ({ ...current, state: "loading", error: "" }));
      try {
        const response = await fetch(`${API_BASE}/api/claims`, {
          signal: controller.signal,
        });

        let body = {};
        try {
          body = await response.json();
        } catch {
          body = {};
        }

        if (!response.ok) {
          setData({
            state: "error",
            claims: [],
            error: "The claim service returned an error.",
            syncedAt: "",
          });
          return;
        }

        setData({
          state: "ready",
          claims: body.claims || [],
          error: "",
          syncedAt: new Date().toLocaleTimeString("en-IN", {
            hour: "numeric",
            minute: "2-digit",
          }),
        });
      } catch (error) {
        if (error.name === "AbortError") return;
        setData({
          state: "error",
          claims: [],
          error:
            "Couldn't reach the claim service. Make sure the backend is running on port 8000.",
          syncedAt: "",
        });
      }
    }

    load();
    return () => controller.abort();
  }, [refreshKey]);

  const statuses = useMemo(
    () => [...new Set(data.claims.map((claim) => claim.status))].sort(),
    [data.claims]
  );

  const flags = useMemo(
    () =>
      [
        ...new Set(data.claims.flatMap((claim) => claim.flags || [])),
      ].sort(),
    [data.claims]
  );

  const needsActionCount = useMemo(
    () =>
      data.claims.filter((claim) =>
        NEEDS_ACTION_STATUSES.includes(claim.status)
      ).length,
    [data.claims]
  );

  const rows = useMemo(() => {
    let filtered = data.claims;

    if (needsAction) {
      filtered = filtered.filter((claim) =>
        NEEDS_ACTION_STATUSES.includes(claim.status)
      );
    }
    if (status !== "all") {
      filtered = filtered.filter((claim) => claim.status === status);
    }
    if (flag !== "all") {
      filtered = filtered.filter((claim) =>
        (claim.flags || []).includes(flag)
      );
    }

    return [...filtered].sort(compareBy(sort));
  }, [data.claims, needsAction, status, flag, sort]);

  const filtersActive =
    needsAction || status !== "all" || flag !== "all" || sort !== "oldest";

  function clearFilters() {
    setNeedsAction(false);
    setStatus("all");
    setFlag("all");
    setSort("oldest");
  }

  return (
    <section className="board">
      <div className="board-head">
        <div>
          <p className="eyebrow">Claims desk</p>
          <h1>Claims queue</h1>
          <p className="lede">
            Every claim, where it stands, and what needs a human decision.
          </p>
        </div>

        <div className={`stat ${data.state}`}>
          <span className="stat-label">Claims in queue</span>
          <strong>{data.state === "ready" ? data.claims.length : "…"}</strong>
          <span className="stat-note">
            {data.state === "ready"
              ? `${needsActionCount} need action · synced ${data.syncedAt}`
              : data.state === "loading"
                ? "Loading from the claim service"
                : "Backend not reachable on port 8000"}
          </span>
        </div>
      </div>

      <div className="queue-toolbar">
        <button
          type="button"
          className={`filter-toggle${needsAction ? " active" : ""}`}
          aria-pressed={needsAction}
          onClick={() => setNeedsAction((current) => !current)}
        >
          Needs action
          <span className="count">{needsActionCount}</span>
        </button>

        <label className="control">
          <span>Status</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="all">All statuses</option>
            {statuses.map((value) => (
              <option key={value} value={value}>
                {statusCopy(value).label}
              </option>
            ))}
          </select>
        </label>

        <label className="control">
          <span>Flag</span>
          <select value={flag} onChange={(event) => setFlag(event.target.value)}>
            <option value="all">All flags</option>
            {flags.map((value) => (
              <option key={value} value={value}>
                {flagLabel(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="control">
          <span>Sort</span>
          <select value={sort} onChange={(event) => setSort(event.target.value)}>
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <div className="toolbar-end">
          {filtersActive && (
            <button type="button" className="link-button" onClick={clearFilters}>
              Clear filters
            </button>
          )}
          <button
            type="button"
            className="refresh"
            onClick={() => setRefreshKey((current) => current + 1)}
          >
            Refresh
          </button>
        </div>
      </div>

      <div className="queue-summary">
        <span>
          Showing <strong>{rows.length}</strong> of {data.claims.length} claims
        </span>
        <span className="legend">
          <span className="legend-dot" aria-hidden="true" />
          Review waiting over 48 hours
        </span>
      </div>

      {data.state === "error" && (
        <p className="queue-error" role="alert">
          {data.error}
        </p>
      )}

      {data.state === "loading" && data.claims.length === 0 ? (
        <p className="queue-empty">Loading claims…</p>
      ) : rows.length === 0 ? (
        <p className="queue-empty">
          No claims match these filters.{" "}
          {filtersActive && (
            <button type="button" className="link-button" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="queue-table">
            <thead>
              <tr>
                <th>Claim</th>
                <th>Customer</th>
                <th>Type</th>
                <th>Status</th>
                <th>Flags</th>
                <th className="num">Payout</th>
                <th>Garage</th>
                <th className="num">Time in status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((claim) => {
                const copy = statusCopy(claim.status);
                const overdue = isOverdue(claim);
                return (
                  <tr
                    key={claim.claim_id}
                    className={overdue ? "overdue" : ""}
                    tabIndex={0}
                    onClick={() => onOpenClaim(claim.claim_id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onOpenClaim(claim.claim_id);
                      }
                    }}
                    aria-label={`Open claim ${claim.claim_id}`}
                  >
                    <td>
                      <strong className="claim-id">{claim.claim_id}</strong>
                      <span className="cell-sub">
                        incident {formatDate(claim.incident_date)}
                      </span>
                    </td>
                    <td>
                      <strong className="customer">
                        {claim.holder_first_name || "—"}
                      </strong>
                      <span className="cell-sub">
                        {[claim.city, claim.vehicle?.reg_no]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </span>
                    </td>
                    <td>{claimTypeLabel(claim.claim_type)}</td>
                    <td>
                      <span className={`status-pill tone-${copy.tone}`}>
                        {copy.label}
                      </span>
                    </td>
                    <td>
                      {(claim.flags || []).length > 0 ? (
                        <span className="flag-list">
                          {claim.flags.map((value) => (
                            <span key={value} className="flag-chip">
                              {flagLabel(value)}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="cell-muted">—</span>
                      )}
                    </td>
                    <td className="num">{formatInr(payoutOf(claim))}</td>
                    <td>{claim.garage_name || "—"}</td>
                    <td className="num">
                      <span className={overdue ? "hours overdue" : "hours"}>
                        {formatHours(claim.hours_in_status)}
                      </span>
                      {overdue && <span className="overdue-chip">48h+</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

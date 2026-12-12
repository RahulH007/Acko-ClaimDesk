export const STATUS_COPY = {
  DOCS_PENDING: { label: "Docs pending", tone: "warn" },
  MANUAL_REVIEW: { label: "Manual review", tone: "wait" },
  SENIOR_REVIEW: { label: "Senior review", tone: "wait" },
  REJECT_RECOMMENDED: { label: "Reject recommended", tone: "bad" },
  CUSTOMER_CONFIRMATION_PENDING: { label: "Awaiting customer", tone: "warn" },
  FAST_TRACK_APPROVED: { label: "Fast-track approved", tone: "good" },
  APPROVED: { label: "Approved", tone: "good" },
  SETTLED: { label: "Settled", tone: "good" },
  REJECTED: { label: "Rejected", tone: "bad" },
  AUTO_CLOSED: { label: "Auto closed", tone: "muted" },
  WITHDRAWN: { label: "Withdrawn", tone: "muted" },
};

const DEFAULT_STATUS = { label: "Unknown", tone: "muted" };

export function statusCopy(status) {
  return STATUS_COPY[status] || DEFAULT_STATUS;
}

export const NEEDS_ACTION_STATUSES = [
  "MANUAL_REVIEW",
  "SENIOR_REVIEW",
  "REJECT_RECOMMENDED",
];

export const CLAIM_TYPE_COPY = {
  accident: "Accident",
  theft: "Theft",
  flood: "Flood",
  glass: "Glass",
};

export function claimTypeLabel(type) {
  return CLAIM_TYPE_COPY[type] || String(type || "—");
}

export const FLAG_COPY = {  EXCLUSION: "Exclusion",
  LATE_INTIMATION: "Late intimation",
  HIGH_VALUE: "High value",
  NCB_ADVISORY: "NCB advisory",
  COMMERCIAL_USE: "Commercial use",
  ALCOHOL: "Alcohol involved",
  NO_LICENCE: "No valid licence",
  EXPIRED_POLICY: "Expired policy",
  PRIOR_CLAIMS: "Prior claims",
};

export function flagLabel(flag) {
  return (
    FLAG_COPY[flag] ||
    String(flag || "")
      .toLowerCase()
      .replaceAll("_", " ")
      .replace(/^./, (letter) => letter.toUpperCase())
  );
}

export const DOCUMENT_COPY = {
  RC: "Registration certificate",
  DRIVING_LICENCE: "Driving licence",
  REPAIR_ESTIMATE: "Repair estimate",
  PHOTOS: "Photos of the damage",
  FIR: "FIR copy",
  BOTH_KEYS: "Both car keys",
};

export function documentLabel(code) {
  return DOCUMENT_COPY[code] || String(code || "").replaceAll("_", " ");
}

export function payoutOf(claim) {
  if (!claim) return null;
  if (claim.payout_inr !== undefined && claim.payout_inr !== null) {
    return claim.payout_inr;
  }
  if (claim.approved_amount_inr !== undefined && claim.approved_amount_inr !== null) {
    return claim.approved_amount_inr;
  }
  if (claim.estimated_payable_inr !== undefined && claim.estimated_payable_inr !== null) {
    return claim.estimated_payable_inr;
  }
  return claim.breakdown?.payout_inr ?? null;
}

export function formatInr(value) {
  if (value === null || value === undefined || value === "") return "—";
  return `₹${Number(value).toLocaleString("en-IN")}`;
}

export function formatHours(hours) {
  if (hours === null || hours === undefined) return "—";
  if (hours < 1) return "< 1 h";
  if (hours < 24) return `${Math.round(hours)} h`;
  const days = Math.floor(hours / 24);
  const rest = Math.round(hours % 24);
  return rest ? `${days}d ${rest}h` : `${days}d`;
}

export function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

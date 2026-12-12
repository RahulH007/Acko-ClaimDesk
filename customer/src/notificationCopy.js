// Customer-facing presentation for outbox templates. Keep the raw template
// code out of the UI; the message body comes from the backend unchanged.
export const NOTIFICATION_COPY = {
  ACK: {
    title: "Claim received",
    tone: "info",
  },
  DOCS_MISSING: {
    title: "Documents needed",
    tone: "action",
  },
  REMINDER: {
    title: "Still waiting for documents",
    tone: "action",
  },
  APPROVED: {
    title: "Claim approved",
    tone: "good",
  },
  NCB_ADVISORY: {
    title: "Your call: claim or keep your bonus",
    tone: "action",
  },
  REJECTED: {
    title: "Claim not approved",
    tone: "bad",
  },
  SETTLED: {
    title: "Claim settled",
    tone: "good",
  },
  WITHDRAWN: {
    title: "Claim withdrawn",
    tone: "muted",
  },
  AUTO_CLOSED: {
    title: "Claim closed",
    tone: "muted",
  },
};

const DEFAULT_COPY = {
  title: "Update on your claim",
  tone: "info",
};

export const ACTION_TEMPLATES = new Set([
  "DOCS_MISSING",
  "REMINDER",
  "NCB_ADVISORY",
]);

export function notificationCopy(template) {
  return NOTIFICATION_COPY[template] || DEFAULT_COPY;
}

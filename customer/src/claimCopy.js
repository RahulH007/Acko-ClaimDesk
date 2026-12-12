export const STATUS_COPY = {
  DOCS_PENDING: {
    label: "Documents needed",
    tone: "warn",
    summary: "We need a few documents before we can assess your repair.",
    next: [
      "Send the documents listed above — photos are usually the quickest to add.",
      "We check what you send within one working day.",
      "Once everything is in, we assess the repair and tell you the approved amount.",
    ],
  },
  MANUAL_REVIEW: {
    label: "With our claims team",
    tone: "wait",
    summary: "A claims specialist is looking at your estimate and documents.",
    next: [
      "We check that the repair cost and damage line up with your policy.",
      "We may call you if we need more detail.",
      "You'll get a decision, usually within two working days.",
    ],
  },
  SENIOR_REVIEW: {
    label: "With a senior reviewer",
    tone: "wait",
    summary: "A senior reviewer is taking a second look at your claim.",
    next: [
      "This happens when a claim is large or close to the policy limit.",
      "The reviewer checks the assessment before we decide.",
      "You'll get a clear answer once that review is done.",
    ],
  },
  CUSTOMER_CONFIRMATION_PENDING: {
    label: "Waiting for your confirmation",
    tone: "warn",
    summary:
      "Your estimated payout is lower than the no-claim bonus you'd lose by claiming.",
    next: [
      "Tell us whether you want to go ahead or withdraw the claim.",
      "If you go ahead, we settle the approved amount.",
      "If you withdraw, your no-claim bonus stays intact.",
    ],
  },
  FAST_TRACK_APPROVED: {
    label: "Approved — fast track",
    tone: "good",
    summary: "Your claim is approved and on the fast track.",
    payoutLabel: "Approved amount",
    payoutNote: "This is the approved amount. We'll arrange payment next.",
    next: [
      "We arrange payment with the garage or to your bank account.",
      "You'll get a message when the money is on its way.",
      "Nothing else is needed from you.",
    ],
  },
  APPROVED: {
    label: "Approved",
    tone: "good",
    summary: "Your claim is approved.",
    payoutLabel: "Approved amount",
    payoutNote: "This is the approved amount. We'll arrange payment next.",
    next: [
      "We arrange payment with the garage or to your bank account.",
      "You'll get a message when the money is on its way.",
      "Nothing else is needed from you.",
    ],
  },
  SETTLED: {
    label: "Settled",
    tone: "good",
    summary: "Your claim is settled and the money has been paid.",
    payoutLabel: "Amount paid",
    payoutNote: "This amount has been paid to you or your garage.",
    next: [
      "Keep the repair bills with your vehicle papers.",
      "Nothing else is needed from you.",
      "If something goes wrong with the repair, reply to our last message.",
    ],
  },
  REJECTED: {
    label: "Not approved",
    tone: "bad",
    summary: "This claim isn't covered under your policy.",
    next: [
      "Our message explains the reason for the decision.",
      "If you think it's wrong, reply and we'll look again.",
      "You can also raise it with your insurer's grievance team.",
    ],
  },
  REJECT_RECOMMENDED: {
    label: "Under review",
    tone: "wait",
    summary: "Our assessment suggests this claim may not be covered.",
    next: [
      "A claims specialist checks the assessment before we decide.",
      "You'll get a clear answer either way.",
      "If we need anything from you, we'll message you.",
    ],
  },
  AUTO_CLOSED: {
    label: "Closed",
    tone: "muted",
    summary: "This claim was closed without a payout.",
    next: [
      "Our last message explains why it was closed.",
      "If you still need help, reply to that message.",
      "You can file a new claim if something else happens.",
    ],
  },
  WITHDRAWN: {
    label: "Withdrawn",
    tone: "muted",
    summary: "You withdrew this claim, so we've stopped work on it.",
    next: [
      "You can file a new claim whenever you need to.",
      "Your no-claim bonus is unaffected.",
    ],
  },
};

const DEFAULT_STATUS = {
  label: "In progress",
  tone: "wait",
  summary: "We're working on your claim.",
  next: [
    "We'll message you when something changes.",
    "If you need an update, reply to our last message.",
  ],
};

export function statusCopy(status) {
  // Never show a raw backend code to the customer.
  return STATUS_COPY[status] || DEFAULT_STATUS;
}

const CLAIM_TYPE_COPY = {
  accident: "Accident",
  theft: "Theft",
  flood: "Flood",
  glass: "Glass damage",
};

export function claimTypeLabel(type) {
  return (
    CLAIM_TYPE_COPY[type] ||
    String(type || "Claim")
      .replaceAll("_", " ")
      .replace(/^./, (letter) => letter.toUpperCase())
  );
}

export function formatDate(value) {
  if (!value) return "Date not recorded";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatTimestamp(value) {
  if (!value) return "";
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

export function formatInr(value) {
  if (value === null || value === undefined || value === "") return "—";
  return `₹${Number(value).toLocaleString("en-IN")}`;
}

export function todayISO() {
  const today = new Date();
  return [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");
}

export const CLAIM_TYPES = [
  {
    value: "accident",
    label: "Accident",
    description: "Collision, impact or other accidental damage",
  },
  {
    value: "theft",
    label: "Theft",
    description: "Car stolen, broken into or taken",
  },
  {
    value: "flood",
    label: "Flood",
    description: "Water damage or a natural calamity",
  },
  {
    value: "glass",
    label: "Glass damage",
    description: "Windshield, window or mirror damage",
  },
];

export const REQUIRED_DOCUMENTS = {
  accident: ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
  theft: ["RC", "DRIVING_LICENCE", "FIR", "BOTH_KEYS"],
  flood: ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
  glass: ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
};

const DOCUMENT_COPY = {
  RC: {
    label: "Registration certificate (RC)",
    hint: "The RC for this car, in the policyholder's name.",
  },
  DRIVING_LICENCE: {
    label: "Driving licence",
    hint: "The licence of the person driving at the time.",
  },
  REPAIR_ESTIMATE: {
    label: "Repair estimate",
    hint: "A garage's written estimate for the repair.",
  },
  PHOTOS: {
    label: "Photos of the damage",
    hint: "Clear photos of the car from a few angles.",
  },
  FIR: {
    label: "FIR copy",
    hint: "The police FIR filed for the theft.",
  },
  BOTH_KEYS: {
    label: "Both car keys",
    hint: "Both keys that came with the vehicle.",
  },
};

export const DOCUMENT_CODES = Object.keys(DOCUMENT_COPY);

export function documentCopy(code) {
  return (
    DOCUMENT_COPY[code] || {
      label: String(code).replaceAll("_", " "),
      hint: "",
    }
  );
}

export const PART_TYPES = [
  { value: "metal", label: "Metal body part" },
  { value: "plastic", label: "Plastic" },
  { value: "rubber", label: "Rubber" },
  { value: "fibreglass", label: "Fibreglass" },
  { value: "glass", label: "Glass" },
  { value: "paint", label: "Paint" },
  { value: "labour", label: "Labour" },
];

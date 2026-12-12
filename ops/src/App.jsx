import { useState } from "react";
import { API_BASE } from "./api";
import ClaimsQueue from "./screens/ClaimsQueue.jsx";
import ClaimDetail from "./screens/ClaimDetail.jsx";

export default function App() {
  const [view, setView] = useState({ name: "queue", claimId: null });

  return (
    <main className="page">
      <header className="topbar">
        <div>
          <span className="brand">
            <span className="brand-logo">
              <img src="/acko-logo.svg" alt="ACKO" />
            </span>
            <span>ClaimDesk</span>
          </span>
          <span className="badge">Ops</span>
        </div>
        <span className="port">localhost:3001</span>
      </header>

      {view.name === "queue" ? (
        <ClaimsQueue
          onOpenClaim={(claimId) => setView({ name: "detail", claimId })}
        />
      ) : (
        <ClaimDetail
          claimId={view.claimId}
          onBack={() => setView({ name: "queue", claimId: null })}
        />
      )}

      <footer>
        Ops app · port 3001 · API {API_BASE}
      </footer>
    </main>
  );
}

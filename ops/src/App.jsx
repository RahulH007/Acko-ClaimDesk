import { useEffect, useState } from "react";
import { API_BASE } from "./api";

export default function App() {
  const [queue, setQueue] = useState({ state: "loading", count: 0 });

  useEffect(() => {
    fetch(`${API_BASE}/api/claims`)
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data) => setQueue({ state: "ready", count: data.claims.length }))
      .catch(() => setQueue({ state: "offline", count: 0 }));
  }, []);

  return (
    <main className="page">
      <header className="topbar">
        <div>
          <span className="brand">ClaimDesk</span>
          <span className="badge">Ops</span>
        </div>
        <span className="port">localhost:3001</span>
      </header>

      <section className="board">
        <div className="board-head">
          <div>
            <p className="eyebrow">Claims desk</p>
            <h1>Good afternoon, Karthik.</h1>
            <p className="lede">
              Every claim, its decision and what needs doing next — in one
              queue.
            </p>
          </div>

          <div className={`stat ${queue.state}`}>
            <span className="stat-label">Claims in queue</span>
            <strong>
              {queue.state === "ready"
                ? queue.count
                : queue.state === "loading"
                  ? "…"
                  : "—"}
            </strong>
            <span className="stat-note">
              {queue.state === "ready"
                ? "Synced with the claim service"
                : queue.state === "loading"
                  ? "Loading from the claim service"
                  : "Backend not reachable on port 8000"}
            </span>
          </div>
        </div>

        <div className="panels">
          <article className="panel">
            <h2>Review queue</h2>
            <p>
              Claims that need a human decision rise to the top with the engine
              reason attached.
            </p>
            <span className="pill">Manual review</span>
          </article>
          <article className="panel">
            <h2>Documents</h2>
            <p>
              See what is missing and send the customer one clear request.
            </p>
            <span className="pill">Docs pending</span>
          </article>
          <article className="panel">
            <h2>Audit trail</h2>
            <p>
              Every status change and note is recorded, so nothing gets lost.
            </p>
            <span className="pill">Always on</span>
          </article>
        </div>
      </section>

      <footer>
        Ops app · port 3001 · API {API_BASE}
      </footer>
    </main>
  );
}

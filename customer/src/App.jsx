import { useEffect, useState } from "react";
import { API_BASE } from "./api";
import FindPolicy from "./screens/FindPolicy.jsx";
import Home from "./screens/Home.jsx";
import FileClaim from "./screens/FileClaim.jsx";
import TrackClaim from "./screens/TrackClaim.jsx";

// Each screen has its own URL so the browser's Back button, refresh and
// shared links work:
//   /                 find your policy (or home, once found)
//   /home             your car and claims
//   /claims/new       file a claim
//   /claims/CL-0112   track a claim
const SESSION_KEY = "claimdesk.customer";

function routeFromPath(pathname) {
  if (pathname === "/claims/new" || pathname === "/claims/new/") {
    return { name: "file", claimId: null };
  }
  const match = pathname.match(/^\/claims\/([^/]+)\/?$/);
  if (match) {
    return { name: "track", claimId: decodeURIComponent(match[1]) };
  }
  return { name: "home", claimId: null };
}

function pathFromRoute(route) {
  if (route.name === "file") return "/claims/new";
  if (route.name === "track") return `/claims/${encodeURIComponent(route.claimId)}`;
  return "/home";
}

function readSession() {
  try {
    return JSON.parse(window.sessionStorage.getItem(SESSION_KEY) || "null");
  } catch {
    return null;
  }
}

export default function App() {
  const [account, setAccount] = useState(null);
  const [route, setRoute] = useState(() => routeFromPath(window.location.pathname));
  // While we re-open a policy remembered in this tab, show a short loading state
  // instead of flashing the "Find your policy" screen.
  const [restoring, setRestoring] = useState(() => Boolean(readSession()));

  useEffect(() => {
    function handlePopState() {
      setRoute(routeFromPath(window.location.pathname));
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // After a refresh, look the policy up again so the claims list is current.
  useEffect(() => {
    const saved = readSession();
    if (!saved) return;

    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`${API_BASE}/api/policies/lookup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(saved),
        });
        if (!response.ok) throw new Error("lookup failed");
        const body = await response.json();
        if (!cancelled) setAccount({ policy: body.policy, claims: body.claims || [] });
      } catch {
        window.sessionStorage.removeItem(SESSION_KEY);
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function navigate(nextRoute, { replace = false } = {}) {
    const path = pathFromRoute(nextRoute);
    if (window.location.pathname !== path) {
      window.history[replace ? "replaceState" : "pushState"](null, "", path);
    }
    setRoute(nextRoute);
    window.scrollTo(0, 0);
  }

  function handleFound(data) {
    setAccount(data);
    window.sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        policy_no: data.policy.policy_no,
        reg_no: data.policy.vehicle?.reg_no || "",
      })
    );
    // Keep a deep link (e.g. /claims/CL-0112) the customer opened before
    // logging in; otherwise go home. Replace, so Back doesn't return to login.
    const target = routeFromPath(window.location.pathname);
    navigate(window.location.pathname === "/" ? { name: "home", claimId: null } : target, {
      replace: true,
    });
  }

  function handleFindAnother() {
    window.sessionStorage.removeItem(SESSION_KEY);
    setAccount(null);
    window.history.pushState(null, "", "/");
    setRoute({ name: "home", claimId: null });
    window.scrollTo(0, 0);
  }

  function handleFiled(claim) {
    setAccount((current) => {
      if (!current) return current;
      const alreadyThere = current.claims.some(
        (item) => item.claim_id === claim.claim_id
      );
      return {
        ...current,
        claims: alreadyThere ? current.claims : [claim, ...current.claims],
      };
    });
    // Replace the form's history entry, so Back from the new claim goes home
    // rather than to a form that was already submitted.
    navigate({ name: "track", claimId: claim.claim_id }, { replace: true });
  }

  const goHome = () => navigate({ name: "home", claimId: null });

  return (
    <main className="page">
      {!account && restoring && (
        <section className="track-shell">
          <p className="muted">Opening your policy…</p>
        </section>
      )}

      {!account && !restoring && <FindPolicy onFound={handleFound} />}

      {account && route.name === "home" && (
        <Home
          policy={account.policy}
          claims={account.claims}
          onFindAnother={handleFindAnother}
          onFileClaim={() => navigate({ name: "file", claimId: null })}
          onTrackClaim={(claimId) => navigate({ name: "track", claimId })}
        />
      )}

      {account && route.name === "file" && (
        <FileClaim
          policy={account.policy}
          onCancel={goHome}
          onFiled={handleFiled}
        />
      )}

      {account && route.name === "track" && route.claimId && (
        <TrackClaim
          key={route.claimId}
          claimId={route.claimId}
          policy={account.policy}
          onBack={goHome}
        />
      )}

      <footer>Customer app · port 3000 · ClaimDesk</footer>
    </main>
  );
}

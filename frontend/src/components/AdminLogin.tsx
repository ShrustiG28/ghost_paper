import { useState, type FormEvent } from "react";
import { api } from "../api";
import type { AdminId } from "../types";

interface AdminLoginProps {
  onLogin: (token: string, adminId: AdminId) => void;
  onBack: () => void;
}

const admins: AdminId[] = ["ADMIN_01", "ADMIN_02", "ADMIN_03", "ADMIN_04", "ADMIN_05"];

export default function AdminLogin({ onLogin, onBack }: AdminLoginProps) {
  const [adminId, setAdminId] = useState<AdminId>("ADMIN_01");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api.adminLogin(adminId, password);
      if (!result.adminId) throw new Error("Trustee identity missing from response");
      onLogin(result.token, result.adminId as AdminId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to sign in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="page-width topbar-inner">
          <button className="brand" onClick={onBack}>
            <span className="brand-mark">GP</span>
            <span>GHOST PAPER <span className="muted">// Trustee Console</span></span>
          </button>
          <button className="button button-outline button-small" onClick={onBack}>Return to overview</button>
        </div>
      </header>
      <main className="auth-shell">
        <section className="auth-card">
          <div className="eyebrow">Trustee identity verification</div>
          <h1>Admin console</h1>
          <p>Sign-in and subsequent session switches are recorded to the replicated ledger.</p>
          {error && <div className="notice error" role="alert">{error}</div>}
          <form className="form-stack" onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="admin-id">Trustee ID</label>
              <select className="select mono" id="admin-id" value={adminId} onChange={(event) => setAdminId(event.target.value as AdminId)}>
                {admins.map((id) => <option key={id}>{id}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="admin-password">Password</label>
              <input className="input" id="admin-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
            </div>
            <button className="button button-primary" disabled={busy}>{busy ? "Verifying…" : "Enter trustee console"}</button>
            <div className="small muted">Demo trustee password: <span className="inline-code">admin123</span></div>
          </form>
        </section>
      </main>
    </div>
  );
}

import { useState, type FormEvent } from "react";
import { api } from "../api";

interface SetterAuthProps {
  onLogin: (token: string, setterId: string) => void;
  onBack: () => void;
}

export default function SetterAuth({ onLogin, onBack }: SetterAuthProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState("1");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api.setterLogin(identifier, password);
      if (!result.setterId) throw new Error("Setter identity missing from response");
      onLogin(result.token, result.setterId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to sign in");
    } finally {
      setBusy(false);
    }
  }

  async function handleRegistration(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api.registerSetter(name, email, Number(topic));
      setMessage(result.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Registration could not be submitted");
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
            <span>GHOST PAPER <span className="muted">// Setter Portal</span></span>
          </button>
          <button className="button button-outline button-small" onClick={onBack}>Return to overview</button>
        </div>
      </header>
      <main className="auth-shell">
        <section className="auth-card">
          <div className="eyebrow">Private author workspace</div>
          <h1>Setter access</h1>
          <p>Access is isolated to your assigned topic and submission quota.</p>
          <div className="tab-row" role="tablist">
            <button className={`tab-button ${mode === "login" ? "active" : ""}`} onClick={() => { setMode("login"); setError(""); setMessage(""); }}>Existing setter</button>
            <button className={`tab-button ${mode === "register" ? "active" : ""}`} onClick={() => { setMode("register"); setError(""); setMessage(""); }}>Request access</button>
          </div>
          {error && <div className="notice error" role="alert">{error}</div>}
          {message && <div className="notice success" role="status">{message}</div>}
          {mode === "login" ? (
            <form className="form-stack" onSubmit={handleLogin}>
              <div className="field">
                <label htmlFor="setter-id">Setter ID or approved email</label>
                <input className="input mono" id="setter-id" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="SETTER_01" autoComplete="username" required />
              </div>
              <div className="field">
                <label htmlFor="setter-password">Password</label>
                <input className="input" id="setter-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
              </div>
              <button className="button button-primary" disabled={busy}>{busy ? "Verifying…" : "Sign in to workspace"}</button>
              <div className="small muted">Demo accounts: <span className="inline-code">SETTER_01</span> – <span className="inline-code">SETTER_40</span> / <span className="inline-code">setter123</span></div>
            </form>
          ) : (
            <form className="form-stack" onSubmit={handleRegistration}>
              <div className="field">
                <label htmlFor="applicant-name">Full name</label>
                <input className="input" id="applicant-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required />
              </div>
              <div className="field">
                <label htmlFor="applicant-email">Email address</label>
                <input className="input" id="applicant-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
              </div>
              <div className="field">
                <label htmlFor="applicant-topic">Assigned topic</label>
                <select className="select" id="applicant-topic" value={topic} onChange={(event) => setTopic(event.target.value)}>
                  {Array.from({ length: 10 }, (_, index) => <option key={index + 1} value={index + 1}>Topic {index + 1}</option>)}
                </select>
              </div>
              <button className="button button-primary" disabled={busy}>{busy ? "Submitting…" : "Broadcast registration request"}</button>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}

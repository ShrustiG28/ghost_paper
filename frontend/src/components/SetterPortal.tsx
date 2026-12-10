import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import type { SetterProfile } from "../types";

interface SetterPortalProps {
  token: string;
  setterId: string;
  onLogout: () => void;
}

export default function SetterPortal({ token, setterId, onLogout }: SetterPortalProps) {
  const [profile, setProfile] = useState<SetterProfile | null>(null);
  const [difficulty, setDifficulty] = useState("1");
  const [prompt, setPrompt] = useState("");
  const [options, setOptions] = useState(["", "", "", ""]);
  const [answer, setAnswer] = useState("A");
  const [bulkJson, setBulkJson] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const result = await api.setterProfile(token);
    setProfile(result);
  }, [token]);

  useEffect(() => {
    refresh().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Unable to load setter profile"));
  }, [refresh]);

  async function handleQuestion(event: FormEvent) {
    event.preventDefault();
    if (!profile) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.submitQuestion(token, {
        topic: profile.topic,
        difficulty: Number(difficulty),
        prompt,
        options,
        answer,
      });
      setPrompt("");
      setOptions(["", "", "", ""]);
      setNotice(`${result.questionId} encrypted and accepted.`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Question could not be submitted");
    } finally {
      setBusy(false);
    }
  }

  async function handleBulk() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const parsed: unknown = JSON.parse(bulkJson);
      if (!Array.isArray(parsed)) throw new Error("Bulk JSON must be an array of question objects");
      const result = await api.submitBulk(token, parsed);
      setBulkJson("");
      setNotice(`${result.accepted} question${result.accepted === 1 ? "" : "s"} encrypted and accepted.`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Bulk upload could not be submitted");
    } finally {
      setBusy(false);
    }
  }

  async function handleDemoFill() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.demoFill(token);
      setNotice(`${result.accepted} demo questions submitted. Bank: ${result.bankTotal.toLocaleString()} / 3,000.`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Demo questions could not be submitted");
    } finally {
      setBusy(false);
    }
  }

  const ratio = profile ? Math.min(100, (profile.submitted / profile.quota) * 100) : 0;

  return (
    <div className="app-shell">
      <header className="console-top">
        <div className="page-width topbar-inner">
          <div className="console-title">
            <span className="brand-mark">GP</span>
            <span>GHOST PAPER <span className="console-meta">// Setter workspace</span></span>
          </div>
          <div className="button-row">
            <span className="mono small">{setterId}</span>
            <button className="button button-outline button-small" onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </header>

      <main className="console-wrap">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">Isolated author workspace</div>
            <h2>Topic {profile?.topic ?? "—"} submissions</h2>
            <p>Only your quota and encrypted submission log are available in this workspace.</p>
          </div>
          {setterId === "SETTER_40" && (
            <button className="button button-primary" onClick={handleDemoFill} disabled={busy || profile?.submitted !== 70}>
              {busy ? "Submitting…" : "Submit Final 5 Demo Questions"}
            </button>
          )}
        </div>

        {error && <div className="notice error" role="alert">{error}</div>}
        {notice && <div className="notice success" role="status">{notice}</div>}

        <div className="panel" style={{ marginTop: 0, marginBottom: 14 }}>
          <div className="quota-header">
            <strong>Submission quota</strong>
            <span className="mono">{profile ? `${profile.submitted} / ${profile.quota} submitted` : "Loading…"}</span>
          </div>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${ratio}%` }} /></div>
        </div>

        <div className="portal-grid">
          <section className="panel" style={{ marginTop: 0 }}>
            <div className="panel-heading">
              <div><h2>Submit a question</h2><p>Four options, one answer key. The submission is encrypted before it enters the setter log.</p></div>
              <span className="status good">AES-256-GCM</span>
            </div>
            <form className="form-stack" onSubmit={handleQuestion}>
              <div className="question-form-grid">
                <div className="field">
                  <label htmlFor="question-topic">Assigned topic</label>
                  <select className="select" id="question-topic" value={profile?.topic ?? 1} disabled>
                    <option value={profile?.topic ?? 1}>Topic {profile?.topic ?? "—"}</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="question-difficulty">Difficulty tier</label>
                  <select className="select" id="question-difficulty" value={difficulty} onChange={(event) => setDifficulty(event.target.value)}>
                    <option value="1">1 — Easy</option>
                    <option value="2">2 — Medium</option>
                    <option value="3">3 — Hard</option>
                  </select>
                </div>
                <div className="field full-span">
                  <label htmlFor="question-prompt">Question</label>
                  <textarea className="textarea" id="question-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} minLength={10} maxLength={2000} required />
                </div>
                {options.map((option, index) => (
                  <div className="field" key={index}>
                    <label htmlFor={`question-option-${index}`}>Option {String.fromCharCode(65 + index)}</label>
                    <input className="input" id={`question-option-${index}`} value={option} onChange={(event) => setOptions((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} required />
                  </div>
                ))}
                <div className="field full-span">
                  <label htmlFor="question-answer">Correct answer</label>
                  <select className="select" id="question-answer" value={answer} onChange={(event) => setAnswer(event.target.value)}>
                    {["A", "B", "C", "D"].map((letter) => <option key={letter} value={letter}>Option {letter}</option>)}
                  </select>
                </div>
              </div>
              <button className="button button-primary" disabled={busy || !profile || profile.submitted >= profile.quota}>
                {busy ? "Encrypting and submitting…" : "Encrypt & submit question"}
              </button>
            </form>

            <div style={{ borderTop: "1px solid var(--line)", marginTop: 22, paddingTop: 18 }}>
              <div className="panel-heading">
                <div><h2>Bulk JSON upload</h2><p>Submit an array matching the question form schema.</p></div>
              </div>
              <textarea className="textarea mono" value={bulkJson} onChange={(event) => setBulkJson(event.target.value)} placeholder={'[\n  {"topic": 1, "difficulty": 2, "prompt": "...", "options": ["A", "B", "C", "D"], "answer": "A"}\n]'} />
              <div className="button-row" style={{ marginTop: 10 }}>
                <button className="button button-outline" onClick={handleBulk} disabled={busy || !bulkJson.trim()}>Validate, encrypt & upload</button>
                <span className="small muted">Max 75 items per request</span>
              </div>
            </div>
          </section>

          <aside className="panel" style={{ marginTop: 0 }}>
            <div className="panel-heading">
              <div><h2>Personal encrypted log</h2><p>Only encrypted records for {setterId} are shown here.</p></div>
            </div>
            {profile?.encryptedLog.length ? profile.encryptedLog.slice().reverse().map((entry) => (
              <div className="encrypted-row" key={entry.questionId}>
                <strong>{entry.questionId}</strong>
                <span className="mono">AES-GCM · {entry.ciphertext.slice(0, 20)}…</span>
              </div>
            )) : <div className="notice">No live submissions yet. Existing seeded items remain isolated from this log.</div>}
          </aside>
        </div>
      </main>
    </div>
  );
}

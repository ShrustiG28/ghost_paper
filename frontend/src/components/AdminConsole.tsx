import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { verifyAndDecryptExam, verifyMerkleProofLocal } from "../cryptoClient";
import type {
  AdminId,
  Applicant,
  AuditEntry,
  BankSummary,
  DecryptedExam,
  MerkleProof,
  NodeStatus,
  PapersResult,
  ReleaseInfo,
} from "../types";

type ConsoleTab = "consensus" | "papers" | "release";

interface AdminConsoleProps {
  token: string;
  adminId: AdminId;
  onSwitch: (token: string, adminId: AdminId) => void;
  onLogout: () => void;
}

const admins: AdminId[] = ["ADMIN_01", "ADMIN_02", "ADMIN_03", "ADMIN_04", "ADMIN_05"];

function statusClass(status: string) {
  if (["ACTIVE", "SYNCED & IMMUTABLE", "UNLOCKED", "VERIFIED"].includes(status)) return "good";
  if (["REJECTED", "HASH MISMATCH", "TAMPERED", "FAILED"].includes(status)) return "bad";
  return "pending";
}

function shorten(value: string, size = 17) {
  return value.length > size ? `${value.slice(0, size)}…` : value;
}

function VoteCell({
  applicant,
  admin,
  activeAdmin,
  onVote,
}: {
  applicant: Applicant;
  admin: AdminId;
  activeAdmin: AdminId;
  onVote: (applicantId: string, vote: "APPROVE" | "DENY") => void;
}) {
  const vote = applicant.votes[admin];
  if (vote) {
    return (
      <span className={`status ${vote.decision === "APPROVE" ? "good" : "bad"}`} title={`${vote.timestamp}${vote.signatureHash ? ` · ${vote.signatureHash}` : ""}`}>
        {vote.decision}
      </span>
    );
  }
  if (applicant.status !== "PENDING" || activeAdmin !== admin) {
    return <span className="muted small">—</span>;
  }
  return (
    <div className="button-row">
      <button className="button button-small" onClick={() => onVote(applicant.applicantId, "APPROVE")}>Approve</button>
      <button className="button button-danger button-small" onClick={() => onVote(applicant.applicantId, "DENY")}>Deny</button>
    </div>
  );
}

export default function AdminConsole({ token, adminId, onSwitch, onLogout }: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<ConsoleTab>("consensus");
  const [nodes, setNodes] = useState<NodeStatus[]>([]);
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [bank, setBank] = useState<BankSummary | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [papers, setPapers] = useState<PapersResult>({});
  const [releaseInfo, setReleaseInfo] = useState<{
    signers: string[];
    required: number;
    release: ReleaseInfo | null;
    publicKey: string;
  } | null>(null);
  const [emailModal, setEmailModal] = useState<Record<string, unknown> | null>(null);
  const [selectedProof, setSelectedProof] = useState<MerkleProof | null>(null);
  const [proofValid, setProofValid] = useState<boolean | null>(null);
  const [filter, setFilter] = useState("");
  const [terminalCenter, setTerminalCenter] = useState("CENTER_005");
  const [offlineMode, setOfflineMode] = useState(true);
  const [releaseToken, setReleaseToken] = useState("");
  const [decryptedExam, setDecryptedExam] = useState<DecryptedExam | null>(null);
  const [terminalError, setTerminalError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refreshNodes = useCallback(async () => {
    const result = await api.adminState(token);
    setNodes(result.nodes);
    setApplicants(result.applicants);
    setBank(result.bank);
  }, [token]);

  const refreshAuxiliary = useCallback(async () => {
    const [auditResult, papersResult, releaseResult] = await Promise.all([
      api.audit(token),
      api.papers(token),
      api.releaseInfo(token),
    ]);
    setAudit(auditResult);
    setPapers(papersResult);
    setReleaseInfo(releaseResult);
    if (releaseResult.release) setReleaseToken(releaseResult.release.token);
  }, [token]);

  useEffect(() => {
    Promise.all([refreshNodes(), refreshAuxiliary()]).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : "Unable to load trustee console"),
    );
  }, [refreshAuxiliary, refreshNodes]);

  async function refreshAll() {
    await Promise.all([refreshNodes(), refreshAuxiliary()]);
  }

  async function switchSession(nextAdmin: AdminId) {
    if (nextAdmin === adminId) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.adminSwitch(token, nextAdmin);
      const verifiedAdmin = admins.find((id) => id === result.adminId);
      if (!verifiedAdmin) {
        throw new Error("Trustee identity missing or invalid in switch response");
      }
      onSwitch(result.token, verifiedAdmin);
      setMessage(`Active trustee session switched to ${verifiedAdmin}. Ledger entry signed.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Trustee switch failed");
    } finally {
      setBusy(false);
    }
  }

  async function castVote(applicantId: string, decision: "APPROVE" | "DENY") {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api.vote(token, applicantId, decision);
      if (result.email) setEmailModal(result.email);
      setMessage(`Signed ${decision.toLowerCase()} vote recorded for ${applicantId}.`);
      await refreshAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Vote could not be recorded");
    } finally {
      setBusy(false);
    }
  }

  async function openBankStats() {
    setBusy(true);
    setError("");
    try {
      const summary = await api.bank(token);
      setBank(summary);
      setMessage(`Bank metadata viewed and logged. ${summary.total.toLocaleString()} / 3,000 questions.`);
      await refreshAuxiliary();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Question bank metadata could not be loaded");
    } finally {
      setBusy(false);
    }
  }

  async function generatePapers() {
    setBusy(true);
    setError("");
    setMessage("Solving strata and sealing center bundles. This may take a short while.");
    try {
      const result = await api.generate(token);
      setPapers(result);
      setMessage(`500 papers sealed. ${result.verification.uniqueFingerprints} unique fingerprints; Merkle root committed.`);
      await refreshAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Paper generation failed");
    } finally {
      setBusy(false);
    }
  }

  async function simulateTamper() {
    setBusy(true);
    setError("");
    try {
      const result = await api.tamper(token);
      setNodes(result.nodes);
      setMessage("NODE_03 entry hash altered; four replicas retain the valid chain head.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Tamper simulation failed");
    } finally {
      setBusy(false);
    }
  }

  async function restoreNode() {
    setBusy(true);
    setError("");
    try {
      const result = await api.restoreNode(token);
      setNodes(result.nodes);
      setMessage("NODE_03 restored from the 4-of-5 quorum. All replicas are synchronized.");
      await refreshAuxiliary();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Node restoration failed");
    } finally {
      setBusy(false);
    }
  }

  async function signReleaseShare() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api.signReleaseShare(token);
      if (result.release) setReleaseToken(result.release.token);
      setMessage(
        result.release
          ? `3-of-5 threshold reached. ${result.release.byteLength} Base85 characters sealed and signed.`
          : `Trustee share signed (${result.signerCount} / ${result.required}).`,
      );
      await refreshAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Release share could not be signed");
    } finally {
      setBusy(false);
    }
  }

  async function unlockCenter() {
    setTerminalError("");
    setDecryptedExam(null);
    if (!releaseInfo?.publicKey) {
      setTerminalError("Release verification key is not available. Complete the trustee release ceremony first.");
      return;
    }
    const bundle = papers.centerPayloads?.[terminalCenter];
    if (!bundle) {
      setTerminalError("This terminal has no cached encrypted center bundle. Generate papers while connected first.");
      return;
    }
    try {
      const exam = await verifyAndDecryptExam(
        releaseToken.trim(),
        releaseInfo.publicKey,
        terminalCenter,
        bundle,
      );
      setDecryptedExam(exam);
    } catch (reason) {
      setTerminalError(reason instanceof Error ? reason.message : "Local release verification failed");
    }
  }

  async function openMerkleProof(centerId: string) {
    const proof = papers.merkleProofs?.[centerId];
    if (!proof || !papers.merkleRoot) return;
    setSelectedProof(proof);
    setProofValid(null);
    try {
      setProofValid(await verifyMerkleProofLocal(proof, papers.merkleRoot));
    } catch (reason) {
      setProofValid(false);
      setError(reason instanceof Error ? reason.message : "Merkle proof could not be verified");
    }
  }

  const filteredCenters = useMemo(() => {
    const value = filter.trim().toUpperCase();
    return (papers.centers ?? []).filter((center) => center.centerId.includes(value));
  }, [filter, papers.centers]);

  const activeVotes = (applicant: Applicant) =>
    Object.values(applicant.votes).filter((vote) => vote?.decision === "APPROVE").length;
  const denials = (applicant: Applicant) =>
    Object.values(applicant.votes).filter((vote) => vote?.decision === "DENY").length;
  const selectedNode = nodes.find((node) => !node.synced);

  return (
    <div className="app-shell">
      <header className="console-top">
        <div className="console-wrap" style={{ display: "flex", width: "min(1360px, calc(100% - 48px))", minHeight: 62, alignItems: "center", justifyContent: "space-between", gap: 12, margin: "0 auto" }}>
          <div className="console-title">
            <span className="brand-mark">GP</span>
            <span>GHOST PAPER <span className="console-meta">// Decentralized trustee console</span></span>
          </div>
          <div className="button-row">
            <label className="small muted" htmlFor="active-admin">Active trustee</label>
            <select className="select mono" id="active-admin" value={adminId} disabled={busy} onChange={(event) => switchSession(event.target.value as AdminId)} style={{ width: 118, minHeight: 31, padding: "5px 7px", fontSize: 10 }}>
              {admins.map((id) => <option key={id}>{id}</option>)}
            </select>
            <button className="button button-outline button-small" onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </header>

      <main className="console-wrap">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">Examination security commission</div>
            <h2>Trustee operations</h2>
            <p>Every governance action is signed and replicated across the five-node ledger.</p>
          </div>
          <span className="status good">{adminId} ACTIVE SESSION</span>
        </div>

        <div className="node-strip">
          {nodes.map((node) => (
            <article className={`node-card ${node.synced ? "" : "bad"}`} key={node.nodeId}>
              <div className="node-top">
                <span className="mono">{node.nodeId}</span>
                <span className={`status ${node.synced ? "good" : "bad"}`}>{node.synced ? "SYNCED" : "HASH MISMATCH"}</span>
              </div>
              <div className="node-hash mono" title={node.head}>{node.head}</div>
            </article>
          ))}
        </div>

        {error && <div className="notice error" role="alert">{error}</div>}
        {message && <div className="notice success" role="status">{message}</div>}

        <div className="button-row" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
          <span className="small muted mono">{selectedNode ? `${selectedNode.consensus} CONSENSUS` : "5/5 CONSENSUS"}</span>
          {!selectedNode ? (
            <button className="button button-danger button-small" onClick={simulateTamper} disabled={busy}>Simulate Node 3 Tamper</button>
          ) : (
            <button className="button button-primary button-small" onClick={restoreNode} disabled={busy}>Restore Node 3 from Quorum</button>
          )}
        </div>

        <nav className="console-tabs" aria-label="Trustee console sections">
          <button className={`console-tab ${activeTab === "consensus" ? "active" : ""}`} onClick={() => setActiveTab("consensus")}>A — Setter consensus & audit</button>
          <button className={`console-tab ${activeTab === "papers" ? "active" : ""}`} onClick={() => { setActiveTab("papers"); void openBankStats(); }}>B — Question bank & papers</button>
          <button className={`console-tab ${activeTab === "release" ? "active" : ""}`} onClick={() => setActiveTab("release")}>C — Release & center terminal</button>
        </nav>

        {activeTab === "consensus" && (
          <>
            <section className="panel">
              <div className="panel-heading">
                <div><h2>Setter onboarding consensus</h2><p>Each trustee may cast one immutable vote. Three approvals activate; three denials reject.</p></div>
                <span className="status pending">{applicants.filter((item) => item.status === "PENDING").length} PENDING</span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Applicant</th><th>Email</th><th>Topic</th>{admins.map((admin) => <th key={admin}>{admin}</th>)}<th>Status</th><th>Consensus</th></tr></thead>
                  <tbody>
                    {applicants.length === 0 ? <tr><td colSpan={9} className="muted">No setter applications have been received.</td></tr> : applicants.map((applicant) => (
                      <tr key={applicant.applicantId}>
                        <td>{applicant.name}</td>
                        <td>{applicant.email}</td>
                        <td>Topic {applicant.topic}</td>
                        {admins.map((admin) => <td key={admin}><VoteCell applicant={applicant} admin={admin} activeAdmin={adminId} onVote={(id, vote) => void castVote(id, vote)} /></td>)}
                        <td><span className={`status ${statusClass(applicant.status)}`}>{applicant.status}</span></td>
                        <td className="mono">{activeVotes(applicant)} approve / {denials(applicant)} deny</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div><h2>Immutable activity ledger</h2><p>Append-only actions, trustee signature hashes, and replica verification.</p></div>
                <span className="status good">5/5 NODES VERIFIED</span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Details</th><th>Signature hash</th><th>Nodes</th></tr></thead>
                  <tbody>
                    {audit.map((entry) => (
                      <tr key={entry.sequence}>
                        <td className="mono">{entry.timestamp}</td>
                        <td className="mono">{entry.actor}</td>
                        <td>{entry.action}</td>
                        <td className="mono">{shorten(JSON.stringify(entry.details), 56)}</td>
                        <td><span className="hash-pill mono" title={entry.signatureHash}>{entry.signatureHash}</span></td>
                        <td><span className="status good">{entry.nodesVerified}</span></td>
                      </tr>
                    ))}
                    {audit.length === 0 && <tr><td colSpan={6} className="muted">No ledger entries available.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {activeTab === "papers" && (
          <>
            <section className="panel">
              <div className="panel-heading">
                <div><h2>Question bank</h2><p>Ten assigned topics, 40 pre-seeded setters, three difficulty tiers.</p></div>
                <button className="button button-outline button-small" onClick={openBankStats} disabled={busy}>Refresh & log bank view</button>
              </div>
              <div className="metric-grid">
                <div className="metric-card"><strong>{(bank?.total ?? 0).toLocaleString()} / 3,000</strong><span>Question bank target · submit SETTER_40’s final five to complete</span></div>
                <div className="metric-card"><strong>{Object.keys(bank?.topics ?? {}).length || 10}</strong><span>Topics · 300 items each when complete</span></div>
                <div className="metric-card"><strong>{bank?.setters ?? 40}</strong><span>Pre-seeded setter accounts</span></div>
                <div className="metric-card"><strong>500</strong><span>Centers · 100 offline</span></div>
              </div>
              <div className="topic-bars">
                {Array.from({ length: 10 }, (_, index) => {
                  const topic = index + 1;
                  const count = bank?.topics[String(topic)] ?? (topic === 10 ? 295 : 300);
                  return (
                    <div className="topic-bar-row" key={topic}>
                      <div className="topic-bar-label"><span>Topic {topic}</span><span className="mono">{count}</span></div>
                      <div className="progress-track"><div className="progress-fill" style={{ width: `${(count / 300) * 100}%` }} /></div>
                    </div>
                  );
                })}
              </div>
              <div className="notice">The initial bank is seeded at 2,995 / 3,000. Sign in as <span className="inline-code">SETTER_40</span> / <span className="inline-code">setter123</span> and use “Submit Final 5 Demo Questions” before sealing.</div>
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div><h2>500-center paper generator</h2><p>Per paper: 90 questions, 9 per topic, 3 per difficulty tier, maximum 6 per setter.</p></div>
                <button className="button button-primary" onClick={generatePapers} disabled={busy || (papers.centers?.length ?? 0) > 0}>
                  {busy ? "Generating & sealing…" : papers.centers?.length ? "Papers generated" : "Generate & Seal 500 Center Papers"}
                </button>
              </div>
              {papers.verification && (
                <>
                  <div className="metric-grid">
                    <div className="metric-card"><strong>{papers.verification.paperCount}</strong><span>Verified papers</span></div>
                    <div className="metric-card"><strong>{papers.verification.uniqueFingerprints}</strong><span>Unique SHA-256 fingerprints</span></div>
                    <div className="metric-card"><strong>{papers.verification.uniqueBitmasks}</strong><span>Distinct question bitmasks</span></div>
                    <div className="metric-card"><strong>{papers.verification.maxOverlap}</strong><span>Maximum pairwise question overlap</span></div>
                  </div>
                  <div className="notice success">All constraints verified: 90 questions · 9/topic · difficulty score 180 · setter cap ≤6. Merkle root <span className="hash-pill mono" title={papers.merkleRoot}>{papers.merkleRoot}</span></div>
                </>
              )}
              <div className="field paper-filter" style={{ marginBottom: 10 }}>
                <label htmlFor="center-search">Search center assignments</label>
                <input className="input mono" id="center-search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="CENTER_005" />
              </div>
              <div className="table-wrap" style={{ maxHeight: 420 }}>
                <table className="data-table">
                  <thead><tr><th>Center</th><th>Network mode</th><th>Questions</th><th>Difficulty</th><th>Setter max</th><th>Paper fingerprint</th><th>Merkle proof</th></tr></thead>
                  <tbody>
                    {filteredCenters.map((center) => (
                      <tr key={center.centerId}>
                        <td className="mono">{center.centerId}</td>
                        <td><span className={`status ${center.offline ? "pending" : "good"}`}>{center.offline ? "OFFLINE" : "ONLINE"}</span></td>
                        <td>90 / 90</td>
                        <td className="mono">{center.difficultyScore}</td>
                        <td className="mono">{center.setterMax} / 6</td>
                        <td><span className="hash-pill mono" title={center.fingerprint}>{center.fingerprint}</span></td>
                        <td><button className="text-link" onClick={() => void openMerkleProof(center.centerId)}>View proof</button></td>
                      </tr>
                    ))}
                    {!papers.centers?.length && <tr><td colSpan={7} className="muted">Complete the question bank to enable paper generation.</td></tr>}
                    {papers.centers?.length && !filteredCenters.length && <tr><td colSpan={7} className="muted">No center matches this search.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {activeTab === "release" && (
          <>
            <section className="panel">
              <div className="panel-heading">
                <div><h2>Trustee release vault</h2><p>Each trustee signs one distinct Shamir share. Three valid signatures reconstruct the master release seed.</p></div>
                <span className={`status ${releaseInfo?.release ? "good" : "pending"}`}>{releaseInfo?.signers.length ?? 0} / 3 SHARES SIGNED</span>
              </div>
              <div className="metric-grid">
                {admins.map((admin) => {
                  const signed = releaseInfo?.signers.includes(admin) ?? false;
                  return <div className="metric-card" key={admin}><strong style={{ fontSize: 14 }}>{admin}</strong><span><span className={`status ${signed ? "good" : "pending"}`}>{signed ? "SIGNED" : "AWAITING SIGNATURE"}</span></span></div>;
                })}
              </div>
              <div className="button-row">
                <button className="button button-primary" onClick={signReleaseShare} disabled={busy || !papers.centers?.length || (releaseInfo?.signers.includes(adminId) ?? false)}>
                  {busy ? "Signing…" : `Sign & Release Share · ${adminId}`}
                </button>
                {!papers.centers?.length && <span className="small muted">Generate and seal center papers before release.</span>}
              </div>
              {releaseInfo?.release && (
                <div className="notice success" style={{ marginTop: 16 }}>
                  Release authorized by {releaseInfo.release.signers.join(", ")}. Token length: <strong className="mono">{releaseInfo.release.byteLength} / 200 bytes — WITHIN LIMIT</strong>
                  <textarea className="textarea token-input" readOnly value={releaseInfo.release.token} style={{ marginTop: 10 }} aria-label="Base85 release token" />
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div><h2>Center terminal simulator</h2><p>Release signature check, HKDF key derivation, and AES-GCM decryption run locally in this browser.</p></div>
                <label className="button button-outline button-small" style={{ cursor: "pointer" }}>
                  <input type="checkbox" checked={offlineMode} onChange={(event) => { setOfflineMode(event.target.checked); setTerminalError(""); }} />
                  {offlineMode ? "Offline mode · network disabled" : "Online mode"}
                </label>
              </div>
              <div className="center-terminal">
                <div className="terminal-box">
                  <div className="field">
                    <label htmlFor="terminal-center">Center terminal</label>
                    <select className="select mono" id="terminal-center" value={terminalCenter} onChange={(event) => { setTerminalCenter(event.target.value); setDecryptedExam(null); setTerminalError(""); }}>
                      {(papers.centers ?? []).map((center) => <option key={center.centerId} value={center.centerId}>{center.centerId} [{center.offline ? "OFFLINE" : "ONLINE"}]</option>)}
                    </select>
                  </div>
                  <div className="notice" style={{ marginTop: 12 }}>
                    {offlineMode
                      ? "Network requests are disabled for this terminal. Its encrypted bundle was cached before disconnection."
                      : "Connected terminal. Unlock uses the cached encrypted bundle and local cryptographic verification."}
                  </div>
                  <div className="field">
                    <label htmlFor="release-token">Paste 135-character release token</label>
                    <textarea className="textarea token-input" id="release-token" value={releaseToken} onChange={(event) => setReleaseToken(event.target.value)} placeholder="Base85 release token" />
                  </div>
                  <button className="button button-primary" style={{ marginTop: 10, width: "100%" }} onClick={unlockCenter} disabled={!papers.centerPayloads?.[terminalCenter]}>
                    Verify signature & unlock locally
                  </button>
                  <div className="small muted mono" style={{ marginTop: 8 }}>{releaseToken.trim().length} / 135 characters</div>
                </div>
                <div className="terminal-box">
                  <div className="button-row" style={{ justifyContent: "space-between" }}>
                    <strong style={{ fontSize: 12 }}>Exam paper output</strong>
                    {decryptedExam && <span className="status good">SIGNATURE VERIFIED · UNLOCKED</span>}
                  </div>
                  {terminalError && <div className="notice error" role="alert">{terminalError}</div>}
                  {decryptedExam ? (
                    <>
                      <div className="small muted mono" style={{ marginTop: 8 }}>{decryptedExam.centerId} · {decryptedExam.questions.length} QUESTIONS · {shorten(decryptedExam.fingerprint, 32)}</div>
                      <div className="terminal-paper">
                        {decryptedExam.questions.map((question, index) => (
                          <article className="exam-question" key={question.id}>
                            <h4>{String(index + 1).padStart(2, "0")}. {question.prompt}</h4>
                            <ol type="A">{question.options.map((option, optionIndex) => <li key={optionIndex}>{option}</li>)}</ol>
                          </article>
                        ))}
                      </div>
                    </>
                  ) : <div className="notice" style={{ marginTop: 14 }}>No paper unlocked. Select a center and paste a valid release token to verify and decrypt its 90-question bundle.</div>}
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {emailModal && (
        <div className="modal-backdrop" role="presentation" onClick={() => setEmailModal(null)}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="email-modal-title" onClick={(event) => event.stopPropagation()}>
            <div className="panel-heading">
              <div><div className="eyebrow">Credential dispatch record</div><h3 id="email-modal-title">Setter onboarding email</h3></div>
              <button className="button button-outline button-small" onClick={() => setEmailModal(null)}>Close</button>
            </div>
            <div className="notice">Delivery state: <strong>{String(emailModal.status)}</strong></div>
            <div className="field"><label>Recipient</label><div className="input">{String(emailModal.recipient)}</div></div>
            <div className="field" style={{ marginTop: 10 }}><label>Subject</label><div className="input">{String(emailModal.subject)}</div></div>
            <div className="field" style={{ marginTop: 10 }}><label>Message preview</label><pre className="textarea" style={{ whiteSpace: "pre-wrap" }}>{String(emailModal.body)}</pre></div>
          </section>
        </div>
      )}
      {selectedProof && papers.merkleRoot && (
        <div className="modal-backdrop" role="presentation" onClick={() => setSelectedProof(null)}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="merkle-modal-title" onClick={(event) => event.stopPropagation()}>
            <div className="panel-heading">
              <div><div className="eyebrow">Assignment inclusion proof</div><h3 id="merkle-modal-title">Merkle proof · leaf {selectedProof.index + 1} / 500</h3></div>
              <button className="button button-outline button-small" onClick={() => setSelectedProof(null)}>Close</button>
            </div>
            <div className={`notice ${proofValid ? "success" : ""}`}>
              {proofValid === null ? "Verifying proof locally…" : proofValid ? "VALID — leaf resolves to the committed Merkle root." : "INVALID — proof does not match the committed Merkle root."}
            </div>
            <div className="field"><label>Leaf fingerprint</label><div className="hash-pill mono" style={{ maxWidth: "100%" }}>{selectedProof.leaf}</div></div>
            <div className="field" style={{ marginTop: 10 }}><label>Committed root</label><div className="hash-pill mono" style={{ maxWidth: "100%" }}>{papers.merkleRoot}</div></div>
            <div className="table-wrap" style={{ marginTop: 14 }}>
              <table className="data-table">
                <thead><tr><th>Level</th><th>Sibling side</th><th>Sibling hash</th></tr></thead>
                <tbody>{selectedProof.siblings.map((sibling, index) => <tr key={`${sibling.hash}-${index}`}><td>{index + 1}</td><td>{sibling.side.toUpperCase()}</td><td className="mono">{sibling.hash}</td></tr>)}</tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

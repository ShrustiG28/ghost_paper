interface LandingPageProps {
  onSetter: () => void;
  onAdmin: () => void;
}

const architecture = [
  {
    number: "01",
    title: "Zero-knowledge setter ingestion",
    detail:
      "Setter workspaces isolate each author’s submissions. Question records are encrypted immediately with AES-256-GCM and remain private to that setter.",
    label: "AES-256-GCM / scoped access",
  },
  {
    number: "02",
    title: "Stratified center segregation",
    detail:
      "A constrained generator draws balanced topic and difficulty strata, enforces setter caps, and seals a unique paper for every examination center.",
    label: "500 papers / 500 fingerprints",
  },
  {
    number: "03",
    title: "Threshold release ceremony",
    detail:
      "Three of five trustee shares authorize release. A compact, signed token unlocks per-center ciphertext—even at air-gapped terminals.",
    label: "3-of-5 / 135-character token",
  },
  {
    number: "04",
    title: "Replicated audit evidence",
    detail:
      "Signed actions enter five synchronized hash-chained ledger replicas. A Merkle root binds the center assignments to a verifiable commitment.",
    label: "5 nodes / SHA-256",
  },
];

export default function LandingPage({ onSetter, onAdmin }: LandingPageProps) {
  return (
    <div>
      <header className="topbar">
        <div className="page-width topbar-inner">
          <a className="brand" href="#home" aria-label="GHOST PAPER home">
            <span className="brand-mark">GP</span>
            <span>GHOST PAPER <span className="muted">// Examination Security Commission</span></span>
          </a>
          <div className="top-actions">
            <button className="button button-outline" onClick={onSetter}>Setter Portal</button>
            <button className="button button-primary" onClick={onAdmin}>Admin Console</button>
          </div>
        </div>
      </header>

      <main id="home">
        <section className="page-width hero">
          <div>
            <div className="eyebrow">Examination integrity infrastructure</div>
            <h1>Trust the process.<br /><span>Verify the paper.</span></h1>
            <p className="hero-copy">
              GHOST PAPER protects the full examination lifecycle—from private
              question authoring to threshold-authorized release at connected
              and air-gapped centers.
            </p>
            <div className="hero-actions">
              <button className="button button-primary" onClick={onAdmin}>Open trustee console</button>
              <button className="button button-outline" onClick={onSetter}>Enter setter portal</button>
            </div>
          </div>

          <div className="hero-visual" aria-label="Center assignment network overview">
            <div className="hero-visual-head">
              <span>ASSIGNMENT MATRIX</span>
              <span>500 / 500</span>
            </div>
            <div className="hero-grid">
              {Array.from({ length: 50 }, (_, index) => (
                <span className="hero-cell" key={index} />
              ))}
            </div>
            <div className="hero-visual-foot">
              <span>100 AIR-GAPPED</span>
              <span>SHA-256 SEALED</span>
            </div>
          </div>
        </section>

        <section className="page-width section" id="architecture">
          <div className="section-heading">
            <div>
              <div className="eyebrow">A verifiable chain of custody</div>
              <h2>One protocol. From authorship to exam-room unlock.</h2>
            </div>
            <span className="section-number">SYSTEM / 01—04</span>
          </div>
          <div className="story-grid">
            {architecture.map((item) => (
              <article className="story-card" key={item.number}>
                <span className="mono">{item.number} / CONTROL</span>
                <h3>{item.title}</h3>
                <p>{item.detail}</p>
                <p className="mono" style={{ marginTop: 16 }}>{item.label}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="page-width section" id="protocol">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Operational scale</div>
              <h2>Balanced generation, deliberate redundancy.</h2>
            </div>
          </div>
          <div className="proof-band">
            <div className="proof-stat"><strong>3,000</strong><span>questions across ten topics</span></div>
            <div className="proof-stat"><strong>500</strong><span>individually sealed center papers</span></div>
            <div className="proof-stat"><strong>100</strong><span>offline-capable locations</span></div>
            <div className="proof-stat"><strong>3 / 5</strong><span>trustee authorization threshold</span></div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="page-width" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <span>GHOST PAPER / Examination Security Commission</span>
          <span className="mono">LOCAL PROTOTYPE · VERIFIABLE BY DESIGN</span>
        </div>
      </footer>
    </div>
  );
}

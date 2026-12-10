# GHOST PAPER

GHOST PAPER is a local hackathon prototype for stratified examination paper generation, threshold-authorized release, offline center unlock, and tamper-evident audit logging.

## Requirements

- Python 3.10 or later
- Node.js 20 or later and npm

## Start the backend

In a terminal:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8001
```

The API starts at `http://127.0.0.1:8001`; interactive API documentation is at `http://127.0.0.1:8001/docs`. On first import, the service seeds and persists 2,995 questions (SETTER_40 has five demo items remaining), then initializes five SQLite ledger replicas under `backend/data/`. Question-bank, setter, application, paper, and release state is stored in `application_state.db`; the signed audit chain is replicated to `node_1.db` through `node_5.db`.

## Start the frontend

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the **Local** URL printed by Vite in the frontend terminal (the configured port is `8080`, and Vite automatically selects another port if it is occupied).

## Demo sequence

1. Use the Setter Portal with `SETTER_40` / `setter123` and select **Submit Final 5 Demo Questions**.
2. Sign in to the Admin Console with any `ADMIN_01`–`ADMIN_05` account and password `admin123`.
3. Use the question-bank tab to generate and seal the 500 center papers.
4. Sign in as three distinct trustees using the active session switcher, and select **Sign & Release Share** once per trustee.
5. In the release tab, paste or use the generated token to verify and unlock a center bundle locally. `CENTER_005` is offline.
6. The node control can simulate an altered replica hash and restore it from the four-node quorum.

Setter demo passwords are `setter123`; trustee demo passwords are `admin123`. New setter applications are approved or denied by trustee votes. In local mode, credential delivery is recorded in the simulated inbox; configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, and optionally `SMTP_FROM` to enable SMTP delivery.

## Configuration and prototype boundary

During local development, the API accepts requests from localhost and `127.0.0.1` on any port, so Vite can use its automatic fallback port without browser CORS errors. Set `CORS_ORIGINS` and `CORS_ORIGIN_REGEX` to your allowed frontend origin(s) when deploying. Set `VITE_API_BASE` at frontend build time when deploying the frontend separately from the API.

This repository is a hackathon prototype, not a production examination deployment. Demo passwords are intentionally shared, trustee signing keys and data are local to the backend host, and the 135-character release token contains its master release seed by design. Production use requires independently provisioned trustee keys, hardened authentication and key custody, operational controls, and a reviewed offline distribution process.

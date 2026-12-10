import type {
  Applicant,
  AuditEntry,
  AuthResult,
  BankSummary,
  Center,
  EncryptedBundle,
  MerkleProof,
  NodeStatus,
  PapersResult,
  ReleaseInfo,
  SetterProfile,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:9000";

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(
        `Cannot reach the GHOST PAPER API at ${API_BASE}. Start the backend with "uvicorn main:app --reload --port 8001" from the backend folder.`,
      );
    }
    throw error;
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status >= 500) {
      throw new Error(
        "The GHOST PAPER backend is not responding. Start it with \"uvicorn main:app --reload --port 8001\" from the backend folder.",
      );
    }
    const detail =
      typeof body === "object" &&
      body !== null &&
      "detail" in body &&
      typeof body.detail === "string"
        ? body.detail
        : `Request failed (${response.status})`;
    throw new Error(detail);
  }
  return body as T;
}

export const api = {
  setterLogin: (identifier: string, password: string) =>
    request<AuthResult>("/api/setters/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    }),
  registerSetter: (name: string, email: string, topic: number) =>
    request<{ applicantId: string; message: string }>("/api/setters/register", {
      method: "POST",
      body: JSON.stringify({ name, email, topic }),
    }),
  setterProfile: (token: string) =>
    request<SetterProfile>("/api/setters/me", {}, token),
  submitQuestion: (
    token: string,
    question: {
      topic: number;
      difficulty: number;
      prompt: string;
      options: string[];
      answer: string;
    },
  ) =>
    request<{ questionId: string; encrypted: string }>(
      "/api/setters/questions",
      { method: "POST", body: JSON.stringify(question) },
      token,
    ),
  submitBulk: (token: string, questions: unknown[]) =>
    request<{ accepted: number }>("/api/setters/questions/bulk", {
      method: "POST",
      body: JSON.stringify({ questions }),
      headers: { Authorization: `Bearer ${token}` },
    }),
  demoFill: (token: string) =>
    request<{ accepted: number; bankTotal: number; setterSubmitted: number }>(
      "/api/setters/demo-fill",
      { method: "POST" },
      token,
    ),
  adminLogin: (adminId: string, password: string) =>
    request<AuthResult>("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ admin_id: adminId, password }),
    }),
  adminSwitch: (token: string, adminId: string) =>
    request<AuthResult>(
      "/api/admin/switch",
      {
        method: "POST",
        body: JSON.stringify({ admin_id: adminId }),
      },
      token,
    ),
  adminState: (token: string) =>
    request<{
      activeAdmin: string;
      nodes: NodeStatus[];
      applicants: Applicant[];
      bank: BankSummary;
      paperGenerated: boolean;
      release: ReleaseInfo | null;
    }>("/api/admin/state", {}, token),
  bank: (token: string) => request<BankSummary>("/api/admin/bank", {}, token),
  applicants: (token: string) =>
    request<Applicant[]>("/api/admin/applicants", {}, token),
  vote: (token: string, applicantId: string, decision: "APPROVE" | "DENY") =>
    request<{ applicant: Applicant; email: Record<string, unknown> | null }>(
      `/api/admin/applicants/${encodeURIComponent(applicantId)}/vote`,
      { method: "POST", body: JSON.stringify({ decision }) },
      token,
    ),
  audit: (token: string) => request<AuditEntry[]>("/api/admin/ledger", {}, token),
  papers: (token: string) => request<PapersResult>("/api/admin/papers", {}, token),
  generate: (token: string) =>
    request<{
      centers: Center[];
      centerPayloads: Record<string, EncryptedBundle>;
      merkleProofs: Record<string, MerkleProof>;
      merkleRoot: string;
      verification: NonNullable<PapersResult["verification"]>;
      generatedAt: string;
    }>("/api/admin/generate", { method: "POST" }, token),
  tamper: (token: string) =>
    request<{ nodes: NodeStatus[] }>(
      "/api/admin/nodes/tamper",
      { method: "POST" },
      token,
    ),
  restoreNode: (token: string) =>
    request<{ nodes: NodeStatus[] }>(
      "/api/admin/nodes/restore",
      { method: "POST" },
      token,
    ),
  releaseInfo: (token: string) =>
    request<{
      signers: string[];
      required: number;
      release: ReleaseInfo | null;
      publicKey: string;
    }>("/api/admin/release", {}, token),
  signReleaseShare: (token: string) =>
    request<{
      signedBy: string;
      signerCount: number;
      required: number;
      release: ReleaseInfo | null;
    }>("/api/admin/release/share", { method: "POST" }, token),
};

export type { EncryptedBundle };

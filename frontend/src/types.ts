export type AdminId =
  | "ADMIN_01"
  | "ADMIN_02"
  | "ADMIN_03"
  | "ADMIN_04"
  | "ADMIN_05";

export interface AuthResult {
  token: string;
  setterId?: string;
  adminId?: AdminId;
}

export interface NodeStatus {
  nodeId: string;
  head: string;
  valid: boolean;
  synced: boolean;
  status: string;
  consensus: string;
}

export interface Vote {
  decision: "APPROVE" | "DENY";
  timestamp: string;
  signatureHash?: string;
}

export interface Applicant {
  applicantId: string;
  name: string;
  email: string;
  topic: number;
  votes: Partial<Record<AdminId, Vote>>;
  status: "PENDING" | "ACTIVE" | "REJECTED";
  setterId: string | null;
  createdAt: string;
  emailStatus?: string;
}

export interface BankSummary {
  total: number;
  topics: Record<string, number>;
  setters: number;
  setterCounts: Record<string, number>;
  difficulty: Record<string, number>;
  complete?: boolean;
}

export interface Center {
  centerId: string;
  offline: boolean;
  fingerprint: string;
  difficultyScore: number;
  setterMax: number;
}

export interface EncryptedBundle {
  nonce: string;
  ciphertext: string;
}

export interface VerificationSummary {
  paperCount: number;
  uniqueFingerprints: number;
  uniqueBitmasks: number;
  minOverlap: number;
  maxOverlap: number;
  constraints: {
    questionsPerPaper: number;
    questionsPerTopic: number;
    difficultyPerTier: number;
    difficultyScore: number;
    maximumPerSetter: number;
  };
}

export interface MerkleSibling {
  side: "left" | "right";
  hash: string;
}

export interface MerkleProof {
  index: number;
  leaf: string;
  siblings: MerkleSibling[];
}

export interface PapersResult {
  generated?: boolean;
  centers?: Center[];
  centerPayloads?: Record<string, EncryptedBundle>;
  merkleProofs?: Record<string, MerkleProof>;
  merkleRoot?: string;
  verification?: VerificationSummary;
  generatedAt?: string;
}

export interface AuditEntry {
  sequence: number;
  timestamp: string;
  actor: string;
  action: string;
  details: Record<string, unknown>;
  signatureHash: string;
  hash: string;
  nodesVerified: string;
}

export interface SetterProfile {
  setterId: string;
  topic: number;
  submitted: number;
  quota: number;
  encryptedLog: Array<{
    questionId: string;
    nonce: string;
    ciphertext: string;
  }>;
}

export interface ReleaseInfo {
  token: string;
  byteLength: number;
  signers: AdminId[];
  timestamp: number;
  examId: number;
  publicKey: string;
}

export interface ExamQuestion {
  id: string;
  topic: number;
  difficulty: number;
  prompt: string;
  options: string[];
}

export interface DecryptedExam {
  centerId: string;
  fingerprint: string;
  questions: ExamQuestion[];
}

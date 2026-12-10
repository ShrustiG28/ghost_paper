import type { DecryptedExam, EncryptedBundle, MerkleProof } from "./types";

const BASE85 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~";

function decodeBase85(value: string): Uint8Array {
  if (!value.length || value.length % 5 !== 0) {
    throw new Error("Release token must be a complete Base85 payload");
  }
  const output = new Uint8Array((value.length / 5) * 4);
  let outputOffset = 0;
  for (let offset = 0; offset < value.length; offset += 5) {
    let number = 0;
    for (let index = 0; index < 5; index += 1) {
      const digit = BASE85.indexOf(value[offset + index]);
      if (digit < 0) throw new Error("Release token contains an invalid Base85 character");
      number = number * 85 + digit;
    }
    if (number > 0xffffffff) throw new Error("Release token contains an invalid Base85 block");
    output[outputOffset++] = number >>> 24;
    output[outputOffset++] = number >>> 16;
    output[outputOffset++] = number >>> 8;
    output[outputOffset++] = number;
  }
  return output;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeHex(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error("Invalid SHA-256 hash");
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyMerkleProofLocal(
  proof: MerkleProof,
  expectedRoot: string,
): Promise<boolean> {
  let current = new Uint8Array(
    await crypto.subtle.digest("SHA-256", decodeHex(proof.leaf)),
  );
  for (const sibling of proof.siblings) {
    const siblingHash = decodeHex(sibling.hash);
    const combined = new Uint8Array(64);
    if (sibling.side === "left") {
      combined.set(siblingHash);
      combined.set(current, 32);
    } else {
      combined.set(current);
      combined.set(siblingHash, 32);
    }
    current = new Uint8Array(await crypto.subtle.digest("SHA-256", combined));
  }
  return toHex(current) === expectedRoot;
}

export async function verifyAndDecryptExam(
  token: string,
  publicKeyBase64: string,
  centerId: string,
  bundle: EncryptedBundle,
): Promise<DecryptedExam> {
  if (token.length !== 135) {
    throw new Error(`Release token must be 135 characters; received ${token.length}`);
  }
  const raw = decodeBase85(token);
  if (raw.length !== 108) throw new Error("Release token must decode to 108 bytes");
  const header = raw.slice(0, 44);
  const signature = raw.slice(44);
  const key = await crypto.subtle.importKey(
    "raw",
    decodeBase64(publicKeyBase64),
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    { name: "Ed25519" },
    key,
    signature,
    header,
  );
  if (!verified) throw new Error("Release signature verification failed");

  const masterSeed = header.slice(12, 44);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    masterSeed,
    "HKDF",
    false,
    ["deriveKey"],
  );
  const centerKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(centerId),
      info: new TextEncoder().encode("ghost-paper-center-v1"),
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: decodeBase64(bundle.nonce),
      additionalData: new TextEncoder().encode(centerId),
    },
    centerKey,
    decodeBase64(bundle.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as DecryptedExam;
}

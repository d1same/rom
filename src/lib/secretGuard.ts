import type { SecretDetection } from "../types/rom";

interface SecretRule {
  kind: string;
  regex: RegExp;
  replacement: string;
}

const SECRET_RULES: SecretRule[] = [
  {
    kind: "BitLocker Recovery Key",
    regex: /\b\d{6}(?:-\d{6}){7}\b/g,
    replacement: "[REDACTED_BITLOCKER_KEY]",
  },
  {
    kind: "Private Key Block",
    regex: /-----BEGIN [A-Z0-9 ]+ PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+ PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    kind: "JWT / Bearer Token",
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: "[REDACTED_JWT]",
  },
  {
    kind: "AWS Access Key",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED_AWS_KEY]",
  },
  {
    kind: "Azure / M365 Client Secret",
    regex: /\b[A-Za-z0-9_~.-]{3,8}~[A-Za-z0-9_~.-]{25,45}\b/g,
    replacement: "[REDACTED_AZURE_SECRET]",
  },
  {
    kind: "Password / Credential Assignment",
    regex: /((?:password|passwd|pwd|laps|secret|api[_-]?key|token)\s*[:=]\s*)(["']?)[^\s"';\r\n]{6,}\2/gi,
    replacement: "$1[REDACTED_SECRET]",
  },
];

/**
 * Scans pasted or double-copied text for MSP secrets (BitLocker, LAPS, JWTs, API keys)
 * and masks them locally BEFORE any prompt ever touches the local LLM.
 */
export function scanAndRedactSecrets(input: string): SecretDetection {
  let redacted = input;
  let matchCount = 0;
  let firstKind: string | null = null;

  for (const rule of SECRET_RULES) {
    const matches = redacted.match(rule.regex);
    if (matches && matches.length > 0) {
      matchCount += matches.length;
      if (!firstKind) firstKind = rule.kind;
      redacted = redacted.replace(rule.regex, rule.replacement);
    }
  }

  return {
    detected: matchCount > 0,
    kind: firstKind,
    redactedText: redacted,
    matchCount,
  };
}

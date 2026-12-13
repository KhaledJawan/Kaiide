// Secret detection and sensitive data filtering. Used before file content enters AI context,
// before indexing, and when parsing env files (only names are ever kept).

const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /(^|\/)\.env(\..*)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore|asc|gpg)$/i,
  /(^|\/)credentials(\.json)?$/i,
  /(^|\/)secrets?\.(json|ya?ml|toml)$/i,
  /(^|\/)service-account.*\.json$/i,
  /(^|\/)google-services\.json$/i,
  /(^|\/)GoogleService-Info\.plist$/i
]

/** .env.example / .env.sample hold names, not values; they are safe to read. */
const SAFE_ENV_TEMPLATES = /(^|\/)\.env\.(example|sample|template|defaults)$/i

export function isSensitivePath(relPath: string): boolean {
  const p = relPath.replace(/\\/g, '/')
  if (SAFE_ENV_TEMPLATES.test(p)) return false
  return SENSITIVE_FILE_PATTERNS.some((re) => re.test(p))
}

interface SecretRule {
  name: string
  re: RegExp
}

const SECRET_RULES: SecretRule[] = [
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: 'AWS access key', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g },
  { name: 'GitHub token', re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
  { name: 'OpenAI-style key', re: /\bsk-(proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: 'Stripe key', re: /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    name: 'credential assignment',
    re: /\b([A-Z0-9_]*(SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|APIKEY|PRIVATE_KEY)[A-Z0-9_]*)\s*[:=]\s*["']?([^\s"'`]{8,})["']?/gi
  },
  { name: 'connection string password', re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]{3,})@/gi }
]

export interface RedactionResult {
  text: string
  redactions: { kind: string; count: number }[]
}

export function redactSecrets(text: string): RedactionResult {
  const counts = new Map<string, number>()
  let out = text
  for (const rule of SECRET_RULES) {
    out = out.replace(rule.re, (match, ...groups: unknown[]) => {
      counts.set(rule.name, (counts.get(rule.name) ?? 0) + 1)
      if (rule.name === 'credential assignment') {
        const key = String(groups[0])
        return `${key}=[REDACTED]`
      }
      if (rule.name === 'connection string password') {
        return `${String(groups[0])}[REDACTED]@`
      }
      return `[REDACTED ${rule.name}]`
    })
  }
  return { text: out, redactions: [...counts].map(([kind, count]) => ({ kind, count })) }
}

export function containsSecret(text: string): boolean {
  return redactSecrets(text).redactions.length > 0
}

/** Parse KEY=value lines and return only the names. Values never leave this function. */
export function envVarNames(content: string): string[] {
  const names = new Set<string>()
  for (const line of content.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)
    if (m?.[1]) names.add(m[1])
  }
  return [...names]
}

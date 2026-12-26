import assert from "node:assert/strict";
import { test } from "node:test";

import { assertSendable, MAX_MESSAGE_LENGTH, SendError } from "../src/lib/sendGuard.ts";

// ── Message length limit ───────────────────────────────────────────
test("a message at exactly the limit is accepted", () => {
  assert.doesNotThrow(() =>
    assertSendable({
      encrypted: false,
      hasKey: false,
      content: "a".repeat(MAX_MESSAGE_LENGTH),
      mediaPath: null,
    }),
  );
});

test("a message over the limit is rejected", () => {
  assert.throws(
    () =>
      assertSendable({
        encrypted: false,
        hasKey: false,
        content: "a".repeat(MAX_MESSAGE_LENGTH + 1),
        mediaPath: null,
      }),
    SendError,
  );
});

test("an encrypted message over the limit is also rejected", () => {
  assert.throws(
    () =>
      assertSendable({
        encrypted: true,
        hasKey: true,
        content: "x".repeat(MAX_MESSAGE_LENGTH + 100),
        mediaPath: null,
      }),
    SendError,
  );
});

test("a media-only message with no text is not subject to the length limit", () => {
  assert.doesNotThrow(() =>
    assertSendable({
      encrypted: false,
      hasKey: false,
      content: null,
      mediaPath: "room/file.png",
    }),
  );
});

// ── Sitemap host header validation ─────────────────────────────────
test("host header validation rejects injection attempts", () => {
  const isValidHost = (host) =>
    /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*(:\d+)?$/.test(host);

  // Valid hosts
  assert.ok(isValidHost("example.com"));
  assert.ok(isValidHost("sub.example.com"));
  assert.ok(isValidHost("localhost:3000"));
  assert.ok(isValidHost("chat.example.org:443"));

  // Invalid hosts — injection attempts
  assert.ok(!isValidHost("evil.com/path"));
  assert.ok(!isValidHost("evil.com?param=1"));
  assert.ok(!isValidHost("javascript:alert(1)"));
  assert.ok(!isValidHost("evil.com\r\nSet-Cookie:bad=1"));
  assert.ok(!isValidHost(""));
  assert.ok(!isValidHost(" evil.com"));
  assert.ok(!isValidHost("evil.com/../other"));
});

// ── Error page: no inline event handlers ───────────────────────────
test("the error page does not use inline onclick handlers", async () => {
  const { renderErrorPage } = await import("../src/lib/error-page.ts");
  const html = renderErrorPage();
  // The error page must not contain inline event handlers that CSP would block.
  assert.ok(!html.includes("onclick="), "error page must not use inline onclick");
  assert.ok(!html.includes("onload="), "error page must not use inline onload");
  assert.ok(!html.includes("onerror="), "error page must not use inline onerror");
  // It should use addEventListener instead.
  assert.ok(html.includes("addEventListener"), "error page should use addEventListener");
});

// ── CSP: no 'unsafe-inline' in script-src ──────────────────────────
// B-3: Call the actual buildCsp function instead of reading source as text.
test("the CSP builder does not include unsafe-inline for scripts", async () => {
  const { buildCsp } = await import("../src/lib/csp.ts");
  const csp = buildCsp("test-nonce-123", "https://test.supabase.co");
  const directives = csp.split("; ").map((d) => d.trim());
  const scriptSrc = directives.find((d) => d.startsWith("script-src"));
  assert.ok(scriptSrc, "script-src directive must exist");
  assert.ok(!scriptSrc.includes("'unsafe-inline'"), "script-src must not contain 'unsafe-inline'");
  assert.ok(scriptSrc.includes("'nonce-"), "script-src must use nonce");
  assert.ok(scriptSrc.includes("'strict-dynamic'"), "script-src must use strict-dynamic");
});

// ── CSP: frame-ancestors is set to none ────────────────────────────
test("the CSP includes frame-ancestors none", async () => {
  const { buildCsp } = await import("../src/lib/csp.ts");
  const csp = buildCsp("test-nonce-123", "https://test.supabase.co");
  assert.ok(csp.includes("frame-ancestors 'none'"), "CSP must include frame-ancestors 'none'");
});

// ── CSP: M-9 uses exact host, not wildcard ─────────────────────────
test("the CSP uses the exact Supabase host when URL is provided", async () => {
  const { buildCsp } = await import("../src/lib/csp.ts");
  const csp = buildCsp("nonce", "https://abcxyz.supabase.co");
  // img-src and media-src must use the exact host, not the wildcard.
  assert.ok(csp.includes("img-src 'self' data: blob: https://abcxyz.supabase.co"), "img-src must use exact host");
  assert.ok(csp.includes("connect-src 'self' https://abcxyz.supabase.co"), "connect-src must use exact host");
});

// ── Security headers present in server.ts ──────────────────────────
test("server.ts applies all baseline security headers", async () => {
  const fs = await import("node:fs/promises");
  const source = await fs.readFile(
    new URL("../src/server.ts", import.meta.url),
    "utf8",
  );
  assert.ok(source.includes("X-Frame-Options"), "server must set X-Frame-Options");
  assert.ok(source.includes("Strict-Transport-Security"), "server must set HSTS");
  assert.ok(source.includes("Permissions-Policy"), "server must set Permissions-Policy");
  assert.ok(source.includes("Referrer-Policy"), "server must set Referrer-Policy");
  assert.ok(source.includes("X-Content-Type-Options"), "server must set X-Content-Type-Options");
});

// ── No hardcoded secrets in source ─────────────────────────────────
test("no plaintext API keys or service role keys in source files", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");

  const suspiciousPatterns = [
    /sb_secret_[a-zA-Z0-9_]+/,
    /SUPABASE_SERVICE_ROLE_KEY\s*=\s*['"][^'"]+['"]/,
    /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/, // JWT pattern
  ];

  const foundIssues = [];

  async function scanDir(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".output") continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await scanDir(fullPath);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        const content = await readFile(fullPath, "utf8");
        for (const pattern of suspiciousPatterns) {
          if (pattern.test(content)) {
            foundIssues.push(`${fullPath}: matches ${pattern}`);
          }
        }
      }
    }
  }

  await scanDir(join(process.cwd(), "src"));
  assert.deepEqual(foundIssues, [], `Potential secrets found: ${foundIssues.join(", ")}`);
});

// ── No eval / Function constructor in source ───────────────────────
test("no eval() or new Function() in source files", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");

  const dangerousPatterns = [
    /\beval\s*\(/,
    /new\s+Function\s*\(/,
    /document\.write\s*\(/,
  ];

  const foundIssues = [];

  async function scanDir(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".output") continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await scanDir(fullPath);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        const content = await readFile(fullPath, "utf8");
        for (const pattern of dangerousPatterns) {
          if (pattern.test(content)) {
            foundIssues.push(`${fullPath}: matches ${pattern}`);
          }
        }
      }
    }
  }

  await scanDir(join(process.cwd(), "src"));
  assert.deepEqual(foundIssues, [], `Dangerous patterns found: ${foundIssues.join(", ")}`);
});

// ── No suspicious comments (backdoor, stealth, exfiltrate) ─────────
test("no suspicious comments in source files", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");

  const suspiciousCommentPatterns = [
    /\/\/.*backdoor/i,
    /\/\/.*stealth/i,
    /\/\/.*exfiltrat/i,
    /\/\/.*phone home/i,
    /\/\/.*don't tell/i,
    /\/\/.*won't notice/i,
    /\/\/.*remove.*later/i,
    /\/\/.*temporary.*hack/i,
  ];

  const foundIssues = [];

  async function scanDir(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".output") continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await scanDir(fullPath);
      } else if (/\.(ts|tsx|js|jsx|sql)$/.test(entry.name)) {
        const content = await readFile(fullPath, "utf8");
        for (const pattern of suspiciousCommentPatterns) {
          if (pattern.test(content)) {
            foundIssues.push(`${fullPath}: matches ${pattern}`);
          }
        }
      }
    }
  }

  await scanDir(join(process.cwd(), "src"));
  await scanDir(join(process.cwd(), "supabase"));
  assert.deepEqual(foundIssues, [], `Suspicious comments found: ${foundIssues.join(", ")}`);
});

// ── No external/unknown URLs in source (phone-home check) ──────────
test("no unexpected external URLs in source files", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");

  // Allowed external hosts — these are the only legitimate external URLs.
  const allowedHosts = [
    "supabase.co",
    "www.sitemaps.org",
    "www.w3.org",
    "example.com",
    "localhost",
    "e2b.app",
    "schema.org",
    "pixeliconlibrary.com",
    "github.com",
  ];

  const urlPattern = /https?:\/\/([a-zA-Z0-9.-]+)/g;
  const foundIssues = [];

  async function scanDir(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".output") continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await scanDir(fullPath);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        const content = await readFile(fullPath, "utf8");
        let match;
        while ((match = urlPattern.exec(content)) !== null) {
          const host = match[1];
          const isAllowed = allowedHosts.some(
            (allowed) => host === allowed || host.endsWith("." + allowed),
          );
          if (!isAllowed) {
            foundIssues.push(`${fullPath}: ${match[0]}`);
          }
        }
      }
    }
  }

  await scanDir(join(process.cwd(), "src"));
  assert.deepEqual(foundIssues, [], `Unexpected external URLs found: ${foundIssues.join(", ")}`);
});

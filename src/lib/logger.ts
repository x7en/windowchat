// Structured JSON logger for server-side use.
//
// Replaces bare console.error/console.warn calls with structured log events
// that log aggregation services (Vercel, Datadog, CloudWatch) can parse
// and filter. Each call emits a single JSON line on stderr.
//
// Usage:
//   import { log } from "@/lib/logger";
//   log.error("send_message_failed", { roomId, userId, error: e.message });
//   log.info("server_started", { port: 3000 });

type LogLevel = "error" | "warn" | "info" | "debug";

interface LogEntry {
  level: LogLevel;
  event: string;
  timestamp: string;
  [key: string]: unknown;
}

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

// In production, emit debug only if explicitly enabled.
const maxLevel: LogLevel = process.env.NODE_ENV === "production" ? "info" : "debug";

function shouldLog(level: LogLevel): boolean {
  return LEVEL_PRIORITY[level] <= LEVEL_PRIORITY[maxLevel];
}

function emit(entry: LogEntry): void {
  if (!shouldLog(entry.level)) return;
  const line = JSON.stringify(entry);
  // stderr for errors/warnings, stdout for info/debug — matches what
  // most log aggregators expect.
  if (entry.level === "error" || entry.level === "warn") {
    process.stderr.write(line + "\n");
  } else {
    process.stdout.write(line + "\n");
  }
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 3) return "[object]";
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      cause: value.cause ? sanitizeValue(value.cause, depth + 1) : undefined,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((v) => sanitizeValue(v, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      // Redact keys that look like secrets
      if (/secret|key|token|password|passcode/i.test(key)) {
        result[key] = "[REDACTED]";
      } else {
        result[key] = sanitizeValue(val, depth + 1);
      }
    }
    return result;
  }
  return value;
}

function createLevel(level: LogLevel) {
  return (event: string, context?: Record<string, unknown>) => {
    const sanitized = sanitizeValue(context ?? {}) as Record<string, unknown>;
    emit({
      level,
      event,
      timestamp: new Date().toISOString(),
      ...sanitized,
    });
  };
}

export const log = {
  error: createLevel("error"),
  warn: createLevel("warn"),
  info: createLevel("info"),
  debug: createLevel("debug"),
};

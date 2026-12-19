# ADR 0008: Use oxc minifier in Vite 8 instead of esbuild drop

## Status

Accepted

## Context

The project upgraded to Vite 8, which replaced esbuild with **oxc** as its
default minifier. The original plan (autopsy item #499) was to use esbuild's
`drop: ['console', 'debugger']` option to strip console statements from
production builds.

## Decision

Use oxc's `compress.dropConsole` and `compress.dropDebugger` options, wired
through rolldown's `output.minify` object in `vite.config.ts`:

```ts
rollupOptions: {
  output: {
    minify: command === "build" ? {
      compress: { dropConsole: true, dropDebugger: true },
      mangle: true,
    } : undefined,
  },
},
```

## Consequences

- **0 `console.*` calls in the production client bundle** (verified).
- **The `esbuild` config option is deprecated** in Vite 8 — using it
  triggers a deprecation warning.
- **`mangle: true` must be specified explicitly** — when `output.minify` is
  an object, Vite uses it directly instead of its default `true`, so the
  full minification options must be spelled out.
- **Server-side third-party code retains console calls** — SSR builds don't
  apply client minification. This is expected (server logs are useful in
  production).

## Alternatives Considered

- **`esbuild.drop`**: Not available — Vite 8 removed esbuild as the default
  minifier. The `esbuild` config option is deprecated.
- **`build.minify: 'terser'` + `terserOptions`**: Would work but adds
  terser as a dependency and is slower than oxc.
- **Manual console stripping via Vite plugin**: Overly complex for a
  built-in feature.

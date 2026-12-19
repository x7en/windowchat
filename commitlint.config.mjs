export default {
  extends: ["@commitlint/config-conventional"],
  // Enforce conventional commits: type(scope): subject
  // Types aligned with the project's PR naming (feat, fix, docs, style, refactor, test, chore, build, ci, perf, revert)
  rules: {
    "type-enum": [
      2,
      "always",
      [
        "feat",
        "fix",
        "docs",
        "style",
        "refactor",
        "test",
        "chore",
        "build",
        "ci",
        "perf",
        "revert",
        "security",
      ],
    ],
    // Subject must be 5-100 chars
    "subject-min-length": [2, "always", 5],
    "subject-max-length": [2, "always", 100],
    // No period at end of subject
    "subject-full-stop": [0],
    // Body lines max 200 chars
    "body-max-line-length": [1, "always", 200],
  },
};

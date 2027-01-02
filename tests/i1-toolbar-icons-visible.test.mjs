import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// I1: The five chat toolbar icons were invisible because 98.css sets
// button { color: transparent } and PixelIcon fills with currentColor.
// The fix: .win-tool-btn { color: #000 } overrides the transparent text
// so the icons render in black.
//
// This test verifies the actual CSS cascade: the .win-tool-btn rule must
// have higher specificity than the bare `button` rule, and its color must
// not be transparent.

/** Compute CSS specificity (a, b, c) for a selector. */
function specificity(sel) {
  const a = (sel.match(/#/g) || []).length;
  const b = (sel.match(/\./g) || []).length + (sel.match(/\[[^\]]+\]/g) || []).length;
  const c = (sel.match(/(^|[\s>+~])([a-z][\w-]*)/gi) || []).length;
  return [a, b, c];
}

/** Compare two specificity tuples. Returns >0 if s1 wins, <0 if s2 wins. */
function compareSpec(s1, s2) {
  for (let i = 0; i < 3; i++) {
    if (s1[i] !== s2[i]) return s1[i] - s2[i];
  }
  return 0;
}

/** Strip CSS comments before parsing. */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Extract all rules that set `color` from a CSS string. */
function extractColorRules(css) {
  const clean = stripComments(css);
  const rules = [];
  const blockRe = /([^{}]+)\{([^}]*)\}/g;
  let m;
  while ((m = blockRe.exec(clean)) !== null) {
    const selectors = m[1].trim();
    const body = m[2];
    const colorMatch = body.match(/(?:^|[\s;])color\s*:\s*([^;]+)/i);
    if (colorMatch) {
      const color = colorMatch[1].trim();
      for (const sel of selectors.split(",")) {
        const trimmed = sel.trim();
        if (trimmed) {
          rules.push({ selector: trimmed, color, specificity: specificity(trimmed) });
        }
      }
    }
  }
  return rules;
}

test("I1: 98.css sets button color to transparent (the cause)", async () => {
  const css = await readFile(new URL("../public/98/98.css", import.meta.url), "utf8");
  const rules = extractColorRules(css);
  const buttonRules = rules.filter((r) => r.selector === "button");
  assert.ok(buttonRules.length > 0, "98.css must have a `button` rule");
  const transparent = buttonRules.find((r) => r.color.includes("transparent"));
  assert.ok(transparent, "98.css must set button color: transparent (the bug cause)");
});

test("I1: styles-chat.css overrides with .win-tool-btn { color: #000 }", async () => {
  const css = await readFile(new URL("../src/styles-chat.css", import.meta.url), "utf8");
  const rules = extractColorRules(css);
  const toolBtn = rules.find((r) => r.selector === ".win-tool-btn");
  assert.ok(toolBtn, ".win-tool-btn must have a color rule");
  assert.ok(
    toolBtn.color.includes("#000") || toolBtn.color.includes("black"),
    ".win-tool-btn color must be black (#000), not transparent",
  );
});

test("I1: .win-tool-btn specificity beats bare button (icons visible)", async () => {
  const css98 = await readFile(new URL("../public/98/98.css", import.meta.url), "utf8");
  const cssChat = await readFile(new URL("../src/styles-chat.css", import.meta.url), "utf8");

  const buttonRule = extractColorRules(css98).find((r) => r.selector === "button");
  const toolBtnRule = extractColorRules(cssChat).find((r) => r.selector === ".win-tool-btn");

  assert.ok(buttonRule, "98.css button rule must exist");
  assert.ok(toolBtnRule, ".win-tool-btn rule must exist");

  // .win-tool-btn has specificity (0,1,0) which beats `button` (0,0,1).
  assert.ok(
    compareSpec(toolBtnRule.specificity, buttonRule.specificity) > 0,
    `.win-tool-btn (${toolBtnRule.specificity}) must have higher specificity than button (${buttonRule.specificity})`,
  );
});

test("I1: all five toolbar buttons in ChatRoom use win-tool-btn class", async () => {
  const src = await readFile(new URL("../src/components/ChatRoom.tsx", import.meta.url), "utf8");
  const count = (src.match(/className="win-tool-btn"/g) || []).length;
  assert.ok(count >= 5, `ChatRoom must have at least 5 win-tool-btn buttons (found ${count})`);
});

test("I1: disabled toolbar buttons get grey color", async () => {
  const css = await readFile(new URL("../src/styles-chat.css", import.meta.url), "utf8");
  assert.match(css, /\.win-tool-btn:disabled\s*\{[^}]*color:\s*#808080/,
    "styles-chat.css must set .win-tool-btn:disabled { color: #808080 }");
});

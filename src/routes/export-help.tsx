import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

export const Route = createFileRoute("/export-help")({
  head: () => ({
    meta: [
      { title: "Export Help — WindowChat" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
    ],
  }),
  component: ExportHelpPage,
});

const BOOKMARKLET =
  "javascript:(function(){var%20s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/x7en/windowchat@3ee996ca90cdab89585c0f0795fc76e7b35c3ddc/public/export-bookmarklet.js';document.body.appendChild(s);})();";

function ExportHelpPage() {
  const [copied, setCopied] = useState(false);

  function copyBookmarklet() {
    navigator.clipboard
      .writeText(BOOKMARKLET)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 3000);
      })
      .catch(() => {
        // Fallback: select the text in the input
        const input = document.getElementById(
          "bookmarklet-url",
        ) as HTMLInputElement | null;
        if (input) {
          input.select();
          input.setSelectionRange(0, 99999);
          document.execCommand("copy");
          setCopied(true);
          setTimeout(() => setCopied(false), 3000);
        }
      });
  }

  return (
    <div
      style={{
        maxWidth: 520,
        margin: "0 auto",
        padding: "20px 16px 60px",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: 16,
        lineHeight: 1.6,
        color: "#222",
      }}
    >
      <h1 style={{ fontSize: 24, marginBottom: 8 }}>
        Export your old chat
      </h1>
      <p style={{ color: "#666", fontSize: 15, marginTop: 0 }}>
        This downloads every message and photo from your Lovable chat as a ZIP
        file, without needing Lovable credits.
      </p>

      <div
        style={{
          background: "#fef3c7",
          border: "1px solid #fcd34d",
          borderRadius: 8,
          padding: "12px 14px",
          fontSize: 14,
          marginBottom: 24,
        }}
      >
        You need to do this on the same phone and browser where you normally
        open your Lovable chat. That browser has your room key stored.
      </div>

      <h2 style={{ fontSize: 18, marginBottom: 8 }}>Step 1 — Copy this</h2>
      <p style={{ marginTop: 0 }}>
        Tap the button to copy the bookmarklet code:
      </p>

      <input
        id="bookmarklet-url"
        readOnly
        value={BOOKMARKLET}
        style={{
          width: "100%",
          padding: "10px",
          fontSize: 12,
          fontFamily: "monospace",
          border: "1px solid #ccc",
          borderRadius: 6,
          boxSizing: "border-box",
          marginBottom: 10,
          color: "#666",
        }}
      />

      <button
        onClick={copyBookmarklet}
        style={{
          padding: "14px 24px",
          fontSize: 16,
          border: "none",
          borderRadius: 8,
          cursor: "pointer",
          background: copied ? "#16a34a" : "#0078d4",
          color: "#fff",
          fontWeight: 600,
          width: "100%",
        }}
      >
        {copied ? "✓ Copied!" : "Copy bookmarklet"}
      </button>

      <h2 style={{ fontSize: 18, marginTop: 28, marginBottom: 8 }}>
        Step 2 — Create a bookmark
      </h2>
      <ol style={{ paddingLeft: 20, margin: 0 }}>
        <li style={{ marginBottom: 8 }}>
          Open <strong>Chrome</strong> and go to any page (your Lovable chat
          page is fine).
        </li>
        <li style={{ marginBottom: 8 }}>
          Tap the <strong>three dots</strong> menu (top right).
        </li>
        <li style={{ marginBottom: 8 }}>
          Tap the <strong>star icon</strong> to bookmark the page.
        </li>
        <li style={{ marginBottom: 8 }}>
          Tap <strong>Edit</strong> (or long-press the bookmark in the
          bookmarks list and tap Edit).
        </li>
        <li style={{ marginBottom: 8 }}>
          Delete the URL field and <strong>paste</strong> what you copied in
          Step 1.
        </li>
        <li style={{ marginBottom: 8 }}>
          Name it something like <strong>"Export Chat"</strong>.
        </li>
        <li style={{ marginBottom: 8 }}>Tap <strong>Save</strong>.</li>
      </ol>

      <h2 style={{ fontSize: 18, marginTop: 28, marginBottom: 8 }}>
        Step 3 — Run it
      </h2>
      <ol style={{ paddingLeft: 20, margin: 0 }}>
        <li style={{ marginBottom: 8 }}>
          Go to <strong>windowchat.lovable.app</strong> — your normal chat
          page. Make sure the chat is loaded.
        </li>
        <li style={{ marginBottom: 8 }}>
          Open the <strong>three dots</strong> menu, tap{" "}
          <strong>Bookmarks</strong> (the star icon).
        </li>
        <li style={{ marginBottom: 8 }}>
          Tap the <strong>"Export Chat"</strong> bookmark you just created.
        </li>
        <li style={{ marginBottom: 8 }}>
          A panel appears on top of the chat. Your room ID and encryption key
          should be pre-filled.
        </li>
        <li style={{ marginBottom: 8 }}>
          Tap <strong>Export ZIP</strong>. Wait for the progress bar to
          finish.
        </li>
      </ol>

      <div
        style={{
          background: "#dbeafe",
          border: "1px solid #93c5fd",
          borderRadius: 8,
          padding: "12px 14px",
          fontSize: 14,
          marginTop: 24,
        }}
      >
        <strong>When the ZIP downloads,</strong> tell me "got it" and I'll
        build the import page on this site that reads the ZIP and creates your
        room with all the old messages re-encrypted.
      </div>

      <div
        style={{
          background: "#fee2e2",
          border: "1px solid #fca5a5",
          borderRadius: 8,
          padding: "12px 14px",
          fontSize: 14,
          marginTop: 16,
        }}
      >
        <strong>If it errors:</strong> take a screenshot or copy the red error
        text and send it to me. The most common issue is an expired session —
        just refresh the Lovable chat page and try the bookmark again.
      </div>

      <p
        style={{
          fontSize: 13,
          color: "#999",
          marginTop: 28,
          textAlign: "center",
        }}
      >
        After you have the ZIP, delete the bookmark — it's no longer needed.
      </p>
    </div>
  );
}

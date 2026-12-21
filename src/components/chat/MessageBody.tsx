// MessageBody — renders a single chat message's text + decrypted media.
// P-4: Memoized so typing in the composer doesn't re-render every visible message.
// Extracted from ChatRoom.tsx (B-4: split by panel).

import { memo, useEffect, useState } from "react";

import { AudioPlayer } from "@/components/AudioPlayer";
import { InlineEmoticon } from "@/components/EmoticonImg";
import { formatFileSize, resolveMediaUrl, splitEmoticons, splitLinks } from "@/lib/chat";
import { msnImageUrl } from "@/lib/msnEmoticons";
import type { ChatMessage } from "@/types";

const MIME_BY_TYPE: Record<string, string> = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/webm",
};

/** Downloads + decrypts an attachment into a temporary object URL. */
function useMediaUrl(message: ChatMessage, roomKeys: CryptoKey[]) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const path = message.media_path;
    if (!path) return;

    resolveMediaUrl(path, roomKeys, MIME_BY_TYPE[message.media_type], message.media_encrypted)
      .then((result) => {
        if (!active) {
          if (result.revoke) URL.revokeObjectURL(result.url);
          return;
        }
        if (result.revoke) objectUrl = result.url;
        setUrl(result.url);
      })
      .catch(() => undefined);

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [message.media_path, message.media_type, message.media_encrypted, roomKeys]);

  return url;
}

export const MessageBody = memo(function MessageBody({
  message,
  text,
  roomKeys,
  onOpenImage,
}: {
  message: ChatMessage;
  text: string | null;
  roomKeys: CryptoKey[];
  onOpenImage: (message: ChatMessage, url: string) => void;
}) {
  const mediaUrl = useMediaUrl(message, roomKeys);

  return (
    <>
      {text ? (
        <p className="win-msg-text">
          {splitLinks(text).map((part, index) =>
            part.href ? (
              <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">
                {part.text}
              </a>
            ) : (
              <span key={index}>
                {splitEmoticons(part.text).map((emo, ei) => {
                  const imgUrl = emo.msnId ? msnImageUrl(emo.msnId) : null;
                  return imgUrl ? (
                    <InlineEmoticon key={ei} id={emo.msnId!} alt={emo.text} />
                  ) : (
                    <span key={ei}>{emo.text}</span>
                  );
                })}
              </span>
            ),
          )}
        </p>
      ) : null}

      {message.media_path && !mediaUrl ? <p className="win-hint">Loading attachment…</p> : null}

      {mediaUrl && message.media_type === "image" ? (
        <button type="button" className="win-thumb" onClick={() => onOpenImage(message, mediaUrl)}>
          <img src={mediaUrl} alt={message.file_name || "Shared image"} loading="lazy" />
        </button>
      ) : null}

      {mediaUrl && message.media_type === "video" ? (
        <video className="win-video" src={mediaUrl} controls playsInline preload="metadata" />
      ) : null}

      {mediaUrl && message.media_type === "audio" ? (
        <AudioPlayer src={mediaUrl} knownDuration={message.duration_seconds ?? null} />
      ) : null}

      {mediaUrl && message.media_type === "document" ? (
        <a className="win-file-card" href={mediaUrl} target="_blank" rel="noopener noreferrer">
          <span className="win-file-icon" aria-hidden="true" />
          <span>
            <strong>{message.file_name || "Attachment"}</strong>
            <br />
            <small>{formatFileSize(message.file_size)}</small>
          </span>
        </a>
      ) : null}
    </>
  );
});

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { AudioPlayer } from "@/components/AudioPlayer";
import { CameraModal } from "@/components/CameraModal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { AnnouncementCard } from "@/components/AnnouncementCard";
import { EmojiPicker } from "@/components/EmojiPicker";
import { ToolbarIcon } from "@/components/ToolbarIcon";
import { MediaPreviewModal } from "@/components/MediaPreviewModal";
import { ProfileDialog } from "@/components/ProfileDialog";
import { VoiceRecorderModal } from "@/components/VoiceRecorderModal";
import { WarningDialog } from "@/components/WarningDialog";
import { supabase } from "@/integrations/supabase/client";
import {
  MAX_FILE_BYTES,
  MESSAGE_PAGE_SIZE,
  countMessages,
  fetchMessages,
  formatFileSize,
  formatTimestamp,
  mediaTypeForFile,
  resolveMediaUrl,
  sendMessage,
  splitLinks,
  splitEmoticons,
  uploadChatMedia,
} from "@/lib/chat";
import { msnImageUrl } from "@/lib/msnEmoticons";
import { InlineEmoticon } from "@/components/EmoticonImg";
import {
  decryptText,
  generateRoomKey,
  importRoomKey,
  loadPrevRoomKey,
  loadRoomKey,
  readPrevRoomKey,
  readRoomKey,
  storePrevRoomKey,
  storeRoomKey,
} from "@/lib/roomCrypto";
import { adminClearRoomMessages, adminDeleteRoom } from "@/lib/roomAdmin.functions";
import { rotateRoomKey, type RotateProgress } from "@/lib/keyRotation";
import {
  distributeKey,
  fetchMyKeyPackages,
  importKeyFromPackage,
  type KeyPackage,
} from "@/lib/keyDistribution";
import { ensureUserKeyPair } from "@/lib/userKeys";
import { generateTotpSecret, totpUri, formatSecretForDisplay } from "@/lib/totp";
import {
  changeRoomPassword,
  disableRoomTotp,
  enableRoomTotp,
  fetchOtherMembersLastRead,
  getRoom,
  kickMember,
  listRoomMembers,
  markRoomRead,
  roomHasTotp,
  type RoomMember,
} from "@/lib/rooms";

import { avatarUrl, getProfiles, type Profile } from "@/lib/profiles";

import type { ChatMessage, RoomSummary } from "@/types";

interface ChatRoomProps {
  roomId: string;
  userId: string | null;
  screenName: string;
  onSignOut: () => void;
  onChangeName: () => void;
}

const MIME_BY_TYPE: Record<string, string> = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/webm",
};

// Downloads + decrypts an attachment into a temporary object URL.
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

function MessageBody({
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
}

export function ChatRoom({ roomId, userId, screenName, onSignOut, onChangeName }: ChatRoomProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [plainText, setPlainText] = useState<Record<string, string>>({});
  const [roomKey, setRoomKey] = useState<CryptoKey | null>(null);
  const [prevRoomKey, setPrevRoomKey] = useState<CryptoKey | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [preview, setPreview] = useState<{ url: string; fileName: string | null } | null>(null);
  const [pinned, setPinned] = useState(true);
  const [unread, setUnread] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    "delete-room" | "clear-messages" | "password" | null
  >(null);
  const [passwordDraft, setPasswordDraft] = useState("");
  const [onlineCount, setOnlineCount] = useState(1);
  const [othersLastRead, setOthersLastRead] = useState<string | null>(null);
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({});
  const [openProfile, setOpenProfile] = useState<{ profile: Profile; fallbackName: string } | null>(
    null,
  );
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [inviteText, setInviteText] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [invitePwOpen, setInvitePwOpen] = useState(false);
  const [invitePwDraft, setInvitePwDraft] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{
    secretHex: string;
    secretBase32: string;
    uri: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpDisabling, setTotpDisabling] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [memberProfiles, setMemberProfiles] = useState<Record<string, Profile>>({});
  const [memberAvatars, setMemberAvatars] = useState<Record<string, string>>({});
  const [kickingId, setKickingId] = useState<string | null>(null);
  const [rotateConfirm, setRotateConfirm] = useState(false);
  const [rotateProgress, setRotateProgress] = useState<{
    phase: string;
    done: number;
    total: number;
  } | null>(null);
  const [rotateResult, setRotateResult] = useState<string | null>(null);
  const [rotateCopied, setRotateCopied] = useState(false);
  const [keyPackages, setKeyPackages] = useState<Record<string, KeyPackage>>({});
  const [distributeOpen, setDistributeOpen] = useState(false);
  const [distributeSelected, setDistributeSelected] = useState<Set<string>>(new Set());
  const [distributing, setDistributing] = useState(false);

  const isAdmin = Boolean(userId && room?.admin_user_id === userId);
  const encryptionOn = room?.encryption_enabled !== false;
  // Current key for encryption (sending); current + previous for decryption.
  // Memoized so the array identity is stable between renders — without this,
  // every MessageBody's useMediaUrl effect restarts on each parent re-render,
  // canceling in-progress attachment downloads and leaving them stuck on
  // "Loading attachment…".
  const decryptKeys = useMemo(
    () => [roomKey, prevRoomKey].filter((key): key is CryptoKey => key !== null),
    [roomKey, prevRoomKey],
  );

  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const pinnedRef = useRef(true);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastTypingSentRef = useRef(0);
  const typingTimeoutRef = useRef<number | null>(null);
  const loadingOlderRef = useRef(false);

  useEffect(() => {
    let active = true;
    loadRoomKey(roomId).then((key) => {
      if (active) setRoomKey(key);
    });
    loadPrevRoomKey(roomId).then((key) => {
      if (active) setPrevRoomKey(key);
    });
    return () => {
      active = false;
    };
  }, [roomId]);

  // Check whether the room has TOTP (2FA) enabled — for the admin settings UI.
  useEffect(() => {
    if (!isAdmin) return;
    void checkTotpStatus();
  }, [roomId, isAdmin]);

  // Ensure the current user has an ECDH key pair (for receiving distributed keys).
  useEffect(() => {
    if (!userId) return;
    ensureUserKeyPair(userId).catch(() => undefined);
  }, [userId]);

  // Fetch key packages addressed to the current user in this room.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchMyKeyPackages(roomId)
      .then((pkgs) => {
        if (active) setKeyPackages(pkgs);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [roomId, userId]);

  // Decrypt message bodies for rendering; legacy plaintext passes through.
  useEffect(() => {
    let active = true;
    (async () => {
      const entries = await Promise.all(
        messages.map(async (message) => {
          const value = message.content ? await decryptText(decryptKeys, message.content) : "";
          return [message.id, value] as const;
        }),
      );
      if (active) setPlainText(Object.fromEntries(entries));
    })();
    return () => {
      active = false;
    };
  }, [messages, decryptKeys]);

  // Names/avatars are read live from profiles so renames update old messages.
  useEffect(() => {
    let active = true;
    const ids = new Set<string>();
    for (const message of messages) {
      if (message.sender_user_id) ids.add(message.sender_user_id);
    }
    if (userId) ids.add(userId);
    const missing = Array.from(ids).filter((id) => !profiles[id]);
    if (missing.length === 0) return;
    getProfiles(missing)
      .then((found) => {
        if (active && Object.keys(found).length) {
          setProfiles((current) => ({ ...current, ...found }));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [messages, profiles, userId]);

  useEffect(() => {
    let active = true;
    (async () => {
      const entries = await Promise.all(
        Object.values(profiles)
          .filter((profile) => profile.avatar_path && !avatarUrls[profile.user_id])
          .map(async (profile) => [profile.user_id, await avatarUrl(profile.avatar_path)] as const),
      );
      const next = Object.fromEntries(
        entries.filter((entry): entry is [string, string] => Boolean(entry[1])),
      );
      if (active && Object.keys(next).length) setAvatarUrls((current) => ({ ...current, ...next }));
    })();
    return () => {
      active = false;
    };
  }, [profiles, avatarUrls]);

  const scrollToBottom = useCallback(() => {
    const node = listRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
    pinnedRef.current = true;
    setPinned(true);
    setUnread(false);
  }, []);

  const load = useCallback(async () => {
    try {
      const rows = await fetchMessages(roomId);
      setMessages(rows);
      setHasOlder(rows.length >= MESSAGE_PAGE_SIZE);
      // Real total, independent of what's paginated in.
      countMessages(roomId)
        .then(setTotalCount)
        .catch(() => undefined);
      if (pinnedRef.current) {
        requestAnimationFrame(scrollToBottom);
      } else {
        setUnread(true);
      }
    } catch {
      setWarning("Could not load messages. Check your connection.");
    }
  }, [roomId, scrollToBottom]);

  // Backward pagination: prepend the previous page and keep the viewport still.
  const loadOlder = useCallback(async () => {
    const node = listRef.current;
    if (!node || loadingOlderRef.current || !hasOlder) return;
    const oldest = messages[0]?.created_at;
    if (!oldest) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const previousHeight = node.scrollHeight;
    try {
      const rows = await fetchMessages(roomId, oldest);
      setHasOlder(rows.length >= MESSAGE_PAGE_SIZE);
      if (rows.length) {
        setMessages((current) => [...rows, ...current]);
        requestAnimationFrame(() => {
          node.scrollTop += node.scrollHeight - previousHeight;
        });
      }
    } catch {
      setWarning("Could not load older messages. Check your connection.");
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [hasOlder, messages, roomId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let active = true;
    getRoom(roomId)
      .then((value) => {
        if (active) setRoom(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [roomId]);

  // Ephemeral presence + typing broadcasts share one per-room channel.
  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel(`presence-${roomId}`, {
      config: { presence: { key: userId } },
    });
    channelRef.current = channel;

    channel
      .on("presence", { event: "sync" }, () => {
        setOnlineCount(Object.keys(channel.presenceState()).length);
      })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const who = (payload as { screen_name?: string })?.screen_name;
        if (!who || who === screenName) return;
        setTypingUser(who);
        if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = window.setTimeout(() => setTypingUser(null), 3000);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          channel.track({ screen_name: screenName, online_at: new Date().toISOString() });
        }
      });

    return () => {
      channelRef.current = null;
      if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
      supabase.removeChannel(channel);
    };
  }, [roomId, userId, screenName]);

  function notifyTyping() {
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2000) return;
    lastTypingSentRef.current = now;
    channelRef.current?.send({
      type: "broadcast",
      event: "typing",
      payload: { screen_name: screenName },
    });
  }

  function insertEmoji(emoji: string) {
    const input = draftInputRef.current;
    if (!input) {
      setDraft((d) => d + emoji);
      return;
    }
    const start = input.selectionStart ?? draft.length;
    const end = input.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + emoji + draft.slice(end);
    setDraft(next);
    // Restore cursor right after the inserted emoji.
    requestAnimationFrame(() => {
      input.focus();
      const pos = start + emoji.length;
      input.setSelectionRange(pos, pos);
    });
  }

  // Read receipts: keep my own last_read_at fresh, and poll other members'.
  useEffect(() => {
    let active = true;

    async function tick() {
      await markRoomRead(roomId);
      const value = await fetchOtherMembersLastRead(roomId);
      if (active) setOthersLastRead(value);
    }

    tick();
    const timer = window.setInterval(tick, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [roomId]);

  async function handleDeleteRoom() {
    setConfirmAction(null);
    try {
      // Server-side: empties storage first, then messages, members and the room.
      await adminDeleteRoom({ data: { roomId } });
      onSignOut();
    } catch (error) {
      setWarning(
        error instanceof Error
          ? `The room could not be deleted: ${error.message}`
          : "The room could not be deleted. Try again.",
      );
    }
  }

  async function handleClearMessages() {
    setConfirmAction(null);
    try {
      await adminClearRoomMessages({ data: { roomId } });
      setMessages([]);
      setTotalCount(0);
    } catch (error) {
      setWarning(
        error instanceof Error
          ? `The messages could not be cleared: ${error.message}`
          : "The messages could not be cleared. Try again.",
      );
    }
  }

  // ── TOTP (authenticator app) setup and disable ────────────────────
  async function checkTotpStatus() {
    try {
      setTotpEnabled(await roomHasTotp(roomId));
    } catch {
      /* ignore */
    }
  }

  async function handleStartTotpSetup() {
    setSettingsOpen(false);
    setTotpCode("");
    const { hex, base32 } = generateTotpSecret();
    const uri = totpUri(roomId, base32);
    try {
      const QRCode = (await import("qrcode")).default;
      const qrDataUrl = await QRCode.toDataURL(uri, { width: 200, margin: 1 });
      setTotpSetup({ secretHex: hex, secretBase32: base32, uri, qrDataUrl });
    } catch {
      setWarning("Could not generate the QR code. You can enter the secret manually.");
      setTotpSetup({ secretHex: hex, secretBase32: base32, uri, qrDataUrl: "" });
    }
  }

  async function handleConfirmTotp() {
    if (!totpSetup || totpCode.length !== 6) return;
    setTotpBusy(true);
    try {
      const ok = await enableRoomTotp(roomId, totpSetup.secretHex, totpCode);
      if (ok) {
        setTotpSetup(null);
        setTotpCode("");
        setTotpEnabled(true);
      } else {
        setWarning("The code didn't match. Make sure your device's clock is correct and try again.");
      }
    } catch (error) {
      setWarning(
        error instanceof Error
          ? `Could not enable 2FA: ${error.message}`
          : "Could not enable 2FA. Try again.",
      );
    } finally {
      setTotpBusy(false);
    }
  }

  async function handleDisableTotp() {
    if (totpCode.length !== 6) return;
    setTotpBusy(true);
    try {
      const ok = await disableRoomTotp(roomId, totpCode);
      if (ok) {
        setTotpDisabling(false);
        setTotpCode("");
        setTotpEnabled(false);
      } else {
        setWarning("The code didn't match. Try again.");
      }
    } catch (error) {
      setWarning(
        error instanceof Error
          ? `Could not disable 2FA: ${error.message}`
          : "Could not disable 2FA. Try again.",
      );
    } finally {
      setTotpBusy(false);
    }
  }

  useEffect(() => {
    const channel = supabase
      .channel(`room-${roomId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `room_id=eq.${roomId}` },
        (payload) => {
          const incoming = payload.new as ChatMessage;
          setMessages((current) => {
            if (current.some((message) => message.id === incoming.id)) return current;
            setTotalCount((count) => count + 1);
            return [...current, incoming];
          });
          if (pinnedRef.current) {
            requestAnimationFrame(scrollToBottom);
          } else {
            setUnread(true);
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [roomId, scrollToBottom]);

  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === "visible") load();
    }
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", load);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", load);
    };
  }, [load]);

  function handleScroll() {
    const node = listRef.current;
    if (!node) return;
    const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
    pinnedRef.current = atBottom;
    setPinned(atBottom);
    if (atBottom) setUnread(false);
    if (node.scrollTop < 64) void loadOlder();
  }

  // Room settings and this device's key load asynchronously. Sending before they
  // arrive could write plaintext into an encrypted room, so hold the draft.
  const settingsLoading = room === null;
  const missingKey = room !== null && encryptionOn && roomKey === null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    if (settingsLoading) {
      setWarning("Still opening the room. Try again in a moment.");
      return;
    }
    if (missingKey) {
      setWarning(
        "This device is missing the room's encryption key. Tap \"Import key\" in the status bar to paste one.",
      );
      return;
    }
    setSending(true);
    setDraft("");
    try {
      await sendMessage({
        roomId,
        senderName: screenName,
        senderUserId: userId,
        content: text,
        mediaType: "text",
        key: encryptionOn ? roomKey : null,
        encrypted: encryptionOn,
      });
      scrollToBottom();
    } catch (error) {
      setDraft(text);
      setWarning(
        error instanceof Error && error.message
          ? `Message could not be sent: ${error.message}`
          : "Message could not be sent. Try again.",
      );
    } finally {
      setSending(false);
    }
  }

  async function uploadAndSend(
    blob: Blob,
    fileName: string,
    mediaType: ChatMessage["media_type"],
    durationSeconds?: number | null,
  ) {
    const key = encryptionOn ? roomKey : null;
    if (settingsLoading) {
      setWarning("Still opening the room. Try again in a moment.");
      return;
    }
    if (encryptionOn && !key) {
      setWarning("This device is missing the room's encryption key, so it can't send attachments.");
      return;
    }
    if (blob.size === 0) {
      setWarning("That recording came through empty. Please try recording again.");
      return;
    }

    setSending(true);
    try {
      // Each step surfaces its own error so failures are identifiable.
      const { path, encrypted } = await uploadChatMedia(roomId, blob, fileName, key);
      await sendMessage({
        roomId,
        senderName: screenName,
        senderUserId: userId,
        content: null,
        mediaPath: path,
        mediaType,
        fileName,
        fileSize: blob.size,
        mediaEncrypted: encrypted,
        durationSeconds: durationSeconds ?? null,
        key,
        encrypted: encryptionOn,
      });
      scrollToBottom();
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "Upload failed. Please try again.");
    } finally {
      setSending(false);
    }
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.size > MAX_FILE_BYTES) {
      setWarning("That file is larger than 10 MB. Please choose a smaller file.");
      return;
    }

    await uploadAndSend(file, file.name, mediaTypeForFile(file));
  }

  async function handleCapture(blob: Blob) {
    setCameraOpen(false);
    await uploadAndSend(blob, `snapshot-${Date.now()}.jpg`, "image");
  }

  async function handleVoice(blob: Blob, durationSeconds: number): Promise<boolean> {
    if (blob.size > MAX_FILE_BYTES) {
      setWarning("That recording is larger than 10 MB. Please record a shorter message.");
      setVoiceOpen(false);
      return false;
    }
    try {
      await uploadAndSend(blob, `voice-${Date.now()}.webm`, "audio", durationSeconds);
      setVoiceOpen(false);
      return true;
    } catch {
      // Keep the modal open so the user sees the error and can retry.
      return false;
    }
  }

  async function handleChangePassword() {
    setConfirmAction(null);
    const next = passwordDraft;
    setPasswordDraft("");
    try {
      const ok = await changeRoomPassword(roomId, next);
      setWarning(
        ok
          ? next
            ? "The room password has been changed."
            : "The room password has been removed — anyone with the room ID can join."
          : "Only the room admin can change the password.",
      );
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "The password could not be changed.");
    }
  }

  function handleShowKey() {
    const stored = readRoomKey(roomId);
    setWarning(
      stored
        ? `Encryption key for this room:\n\n${stored}\n\nShare it only with people who should read this room's history.`
        : "This device no longer has the encryption key for this room.",
    );
  }

  function handleImportKey() {
    const pasted = window.prompt(
      "Paste the encryption key for this room (base64):",
    );
    if (!pasted || !pasted.trim()) return;
    importRoomKey(pasted)
      .then(() => {
        storeRoomKey(roomId, pasted.trim());
        return loadRoomKey(roomId);
      })
      .then((key) => {
        if (key) {
          setRoomKey(key);
          setWarning("Encryption key imported. You can now read and send messages.");
        } else {
          setWarning("That key could not be loaded. Check that you pasted the full base64 string.");
        }
      })
      .catch(() => {
        setWarning("That key was not valid. Make sure you copied the entire base64 string with no extra characters.");
      });
  }

  function handleInvite() {
    setInvitePwDraft("");
    setInvitePwOpen(true);
  }

  function generateInvite() {
    const key = readRoomKey(roomId);
    const pw = invitePwDraft;
    setInvitePwOpen(false);
    setInvitePwDraft("");

    const lines = [
      `Room: ${roomId}`,
      pw ? `Password: ${pw}` : "Password: (none)",
      key ? `Encryption Key: ${key}` : null,
    ].filter((line): line is string => line !== null);

    setInviteCopied(false);
    setInviteText(lines.join("\n"));
  }

  function copyInvite() {
    if (!inviteText) return;
    navigator.clipboard
      ?.writeText(inviteText)
      .then(() => {
        setInviteCopied(true);
        setTimeout(() => setInviteCopied(false), 3000);
      })
      .catch(() => {
        setWarning("Could not copy automatically. Select the text and copy manually.");
      });
  }

  async function openMembers() {
    setSettingsOpen(false);
    setMembersOpen(true);
    setMemberProfiles({});
    setMemberAvatars({});
    try {
      const rows = await listRoomMembers(roomId);
      setMembers(rows);
      const ids = rows.map((row) => row.user_id);
      const found = await getProfiles(ids);
      setMemberProfiles(found);
      const entries = await Promise.all(
        Object.values(found)
          .filter((profile) => profile.avatar_path)
          .map(async (profile) => [profile.user_id, await avatarUrl(profile.avatar_path)] as const),
      );
      setMemberAvatars(
        Object.fromEntries(
          entries.filter((entry): entry is [string, string] => Boolean(entry[1])),
        ),
      );
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "Could not load members.");
      setMembersOpen(false);
    }
  }

  async function handleKick(userId: string) {
    setKickingId(userId);
    try {
      const ok = await kickMember(roomId, userId);
      if (ok) {
        setMembers((current) => current.filter((row) => row.user_id !== userId));
      } else {
        setWarning("That member could not be removed. You must be the room admin.");
      }
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "That member could not be removed.");
    } finally {
      setKickingId(null);
    }
  }

  async function handleRotateKey() {
    setRotateConfirm(false);
    if (!roomKey) {
      setWarning("This device has no room key, so it cannot rotate.");
      return;
    }
    setRotateProgress({ phase: "fetch", done: 0, total: 0 });
    try {
      // Generate the new key and promote it BEFORE touching the database.
      // If the rotation dies partway, the new key is already in localStorage,
      // so a retry re-uses it (passed back in as decryptKeys[0]) instead of
      // stranding already-re-encrypted messages under a lost key.
      const { key: newKey, exported } = await generateRoomKey();
      const oldExported = readRoomKey(roomId);
      if (oldExported) storePrevRoomKey(roomId, oldExported);
      storeRoomKey(roomId, exported);
      setPrevRoomKey(roomKey);
      setRoomKey(newKey);

      // decryptKeys from the closure still holds the old set; prepend newKey
      // so already-re-encrypted rows (from a prior partial run) decrypt too.
      await rotateRoomKey(roomId, [newKey, ...decryptKeys], newKey, (p: RotateProgress) =>
        setRotateProgress({ phase: p.phase, done: p.done, total: p.total }),
      );

      setRotateResult(exported);
    } catch (error) {
      setWarning(
        error instanceof Error
          ? `Key rotation incomplete: ${error.message}. Your new key is saved — retry to finish re-encrypting the remaining messages.`
          : "Key rotation incomplete. Your new key is saved — retry to finish re-encrypting the remaining messages.",
      );
    } finally {
      setRotateProgress(null);
    }
  }

  function copyRotatedKey() {
    if (!rotateResult) return;
    navigator.clipboard
      ?.writeText(rotateResult)
      .then(() => {
        setRotateCopied(true);
        setTimeout(() => setRotateCopied(false), 3000);
      })
      .catch(() => {
        setWarning("Could not copy automatically. Select the text and copy manually.");
      });
  }

  async function handleImportFromPackage(pkg: KeyPackage) {
    if (!userId) throw new Error("Not signed in.");
    await importKeyFromPackage(roomId, userId, pkg);
    // Reload both keys so the chat re-decrypts with the new key.
    const newKey = await loadRoomKey(roomId);
    const prevKey = await loadPrevRoomKey(roomId);
    setRoomKey(newKey);
    setPrevRoomKey(prevKey);
    // Update the package status in state so the button disappears.
    setKeyPackages((current) => ({
      ...current,
      [pkg.announcement_id ?? ""]: { ...pkg, imported_at: new Date().toISOString() },
    }));
  }

  function openDistribute() {
    // Pre-select all current members except the admin.
    const selected = new Set<string>();
    for (const member of members) {
      if (member.user_id !== userId) selected.add(member.user_id);
    }
    setDistributeSelected(selected);
    setDistributeOpen(true);
  }

  function toggleDistributeRecipient(id: string) {
    setDistributeSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleDistributeAll() {
    setDistributeSelected((current) => {
      const allSelected = current.size === members.filter((m) => m.user_id !== userId).length;
      if (allSelected) return new Set();
      const next = new Set<string>();
      for (const member of members) {
        if (member.user_id !== userId) next.add(member.user_id);
      }
      return next;
    });
  }

  async function handleDistributeKey() {
    if (!userId || !isAdmin) return;
    setDistributing(true);
    try {
      const recipientIds = Array.from(distributeSelected);
      const message =
        "A new encryption key is available for this room. Please import it to continue reading messages.";
      await distributeKey(roomId, userId, recipientIds, message);
      setDistributeOpen(false);
      setDistributeSelected(new Set());
      setWarning("Encryption key distributed. Selected members will see an announcement with an Import button in the chat.");
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "Distribution failed.");
    } finally {
      setDistributing(false);
    }
  }

  return (
    <div className="desktop">
      <div className="window win-chat">
        <div className="title-bar">
          <div className="title-bar-text">
            <span className="win-chat-icon" aria-hidden="true" />
            {room?.name ?? roomId} - Chatroom
          </div>
          <div className="title-bar-controls">
            <button aria-label="Minimize" type="button" onClick={() => setMinimized(true)} />
            <button aria-label="Maximize" type="button" onClick={() => setMinimized(false)} />
            <button aria-label="Close" type="button" onClick={onSignOut} />
          </div>
        </div>

        {minimized ? null : (
          <div className="window-body win-chat-body">
            <div className="win-msg-wrap">
              <div className="win-msg-list sunken-panel" ref={listRef} onScroll={handleScroll}>
                {hasOlder ? (
                  <p className="win-hint" style={{ textAlign: "center" }}>
                    <button type="button" disabled={loadingOlder} onClick={() => void loadOlder()}>
                      {loadingOlder ? "Loading..." : "Load older messages"}
                    </button>
                  </p>
                ) : null}
                {messages.length === 0 ? (
                  <p className="win-hint">No messages yet. Say hello!</p>
                ) : null}
                {messages.map((message) => {
                  // Announcement messages render as full-width cards, not bubbles.
                  if (message.is_announcement) {
                    return (
                      <AnnouncementCard
                        key={message.id}
                        message={message}
                        text={plainText[message.id] ?? ""}
                        keyPackage={keyPackages[message.id] ?? null}
                        userId={userId}
                        isAdmin={isAdmin}
                        onImport={handleImportFromPackage}
                      />
                    );
                  }
                  const senderProfile = message.sender_user_id
                    ? profiles[message.sender_user_id]
                    : undefined;
                  const mine = message.sender_user_id
                    ? message.sender_user_id === userId
                    : message.sender_name === screenName;
                  const displayName = senderProfile?.display_name ?? message.sender_name;
                  const seen =
                    mine && othersLastRead !== null && othersLastRead >= message.created_at;
                  return (
                    <div key={message.id} className={mine ? "win-msg win-msg-mine" : "win-msg"}>
                      <div className="win-msg-meta">
                        <button
                          type="button"
                          className="win-sender"
                          disabled={!senderProfile}
                          onClick={() =>
                            senderProfile
                              ? setOpenProfile({
                                  profile: senderProfile,
                                  fallbackName: message.sender_name,
                                })
                              : undefined
                          }
                        >
                          <strong>{displayName}</strong>
                          {senderProfile?.user_tag ? (
                            <span className="win-user-tag">{senderProfile.user_tag}</span>
                          ) : null}
                        </button>
                        <span>{formatTimestamp(message.created_at)}</span>
                      </div>
                      <div className="win-bubble">
                        <MessageBody
                          message={message}
                          text={plainText[message.id] ?? null}
                          roomKeys={decryptKeys}
                          onOpenImage={(item, url) => setPreview({ url, fileName: item.file_name })}
                        />
                      </div>
                      {seen ? (
                        <div className="win-msg-meta">
                          <span>Seen</span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {typingUser ? <p className="win-hint">{typingUser} is typing…</p> : null}

              {settingsLoading ? (
                <p className="win-hint">Opening the room…</p>
              ) : missingKey ? (
                <p className="win-hint">
                  This device has no copy of the room key. Tap{" "}
                  <button type="button" className="win-link" onClick={handleImportKey}>
                    Import key
                  </button>{" "}
                  to paste one, or ask the room admin to share it.
                </p>
              ) : null}

              {!pinned && unread ? (
                <button type="button" className="win-new-messages" onClick={scrollToBottom}>
                  New Messages ↓
                </button>
              ) : null}
            </div>

            <form className="win-actionbar" onSubmit={handleSubmit}>
              <div className="win-toolbar">
                <button
                  type="button"
                  onClick={() => setEmojiOpen(true)}
                  disabled={sending || settingsLoading}
                  aria-label="Emoticons"
                  className="win-tool-btn"
                >
                  <ToolbarIcon name="emoji.png" size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending || settingsLoading}
                  className="win-tool-btn"
                >
                  <ToolbarIcon name="attach.png" size={18} />
                  <span>Attach</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  disabled={sending || settingsLoading}
                  className="win-tool-btn"
                >
                  <ToolbarIcon name="snapshot.png" size={18} />
                  <span>Snap</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVoiceOpen(true)}
                  disabled={sending || settingsLoading}
                  className="win-tool-btn"
                >
                  <ToolbarIcon name="record.png" size={18} />
                  <span>Voice message</span>
                </button>
              </div>
              <div className="win-input-row">
                <input
                  ref={draftInputRef}
                  type="text"
                  value={draft}
                  placeholder={`Message as ${screenName}`}
                  aria-label="Message"
                  onChange={(event) => {
                    setDraft(event.target.value);
                    notifyTyping();
                  }}
                />
                <button
                  type="submit"
                  disabled={sending || settingsLoading || missingKey || !draft.trim()}
                  className="win-tool-btn"
                >
                  <ToolbarIcon name="send.png" size={18} />
                  <span>Send</span>
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.txt,.zip,.xls,.xlsx,.ppt,.pptx"
                onChange={handleFile}
              />
            </form>
          </div>
        )}

        <div className="status-bar">
          <p className="status-bar-field">Signed in as {screenName}</p>
          <p className="status-bar-field">
            {totalCount} messages · {onlineCount} online
          </p>
          <p className="status-bar-field">
            <button type="button" className="win-link" onClick={onChangeName}>
              Profile
            </button>
          </p>
          <p className="status-bar-field">
            <button type="button" className="win-link" onClick={handleInvite}>
              Invite
            </button>
          </p>
          {isAdmin ? (
            <p className="status-bar-field">
              <button type="button" className="win-link" onClick={() => setSettingsOpen(true)}>
                Settings
              </button>
            </p>
          ) : null}
        </div>
      </div>

      {emojiOpen ? (
        <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />
      ) : null}

      {cameraOpen ? (
        <CameraModal onCapture={handleCapture} onClose={() => setCameraOpen(false)} />
      ) : null}

      {voiceOpen ? (
        <VoiceRecorderModal onSend={handleVoice} onClose={() => setVoiceOpen(false)} />
      ) : null}

      {preview ? (
        <MediaPreviewModal
          url={preview.url}
          fileName={preview.fileName}
          onClose={() => setPreview(null)}
        />
      ) : null}

      {confirmAction === "delete-room" ? (
        <ConfirmDialog
          title="Delete Room"
          message={`Delete "${room?.name ?? roomId}" permanently? All messages will be removed.`}
          confirmLabel="Delete"
          onConfirm={handleDeleteRoom}
          onCancel={() => setConfirmAction(null)}
        />
      ) : null}

      {confirmAction === "clear-messages" ? (
        <ConfirmDialog
          title="Clear All Messages"
          message="Delete every message in this room? This cannot be undone."
          confirmLabel="Clear"
          onConfirm={handleClearMessages}
          onCancel={() => setConfirmAction(null)}
        />
      ) : null}

      {confirmAction === "password" ? (
        <ConfirmDialog
          title="Change Room Password"
          message="Set a new room password. Leave it blank to make the room passwordless. Current members are unaffected."
          confirmLabel="Save"
          onConfirm={handleChangePassword}
          onCancel={() => {
            setPasswordDraft("");
            setConfirmAction(null);
          }}
        >
          <div className="field-row-stacked" style={{ width: "100%" }}>
            <label htmlFor="new-password">New password:</label>
            <input
              id="new-password"
              type="text"
              autoComplete="off"
              value={passwordDraft}
              onChange={(event) => setPasswordDraft(event.target.value)}
            />
          </div>
        </ConfirmDialog>
      ) : null}

      {openProfile ? (
        <ProfileDialog
          profile={openProfile.profile}
          fallbackName={openProfile.fallbackName}
          onClose={() => setOpenProfile(null)}
        />
      ) : null}

      {warning ? <WarningDialog message={warning} onClose={() => setWarning(null)} /> : null}

      {settingsOpen ? (
        <div className="win-overlay" role="dialog" aria-label="Room settings">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Room Settings — {room?.name ?? roomId}</div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" onClick={() => setSettingsOpen(false)} />
              </div>
            </div>
            <div className="window-body">
              <p className="win-hint" style={{ marginTop: 0 }}>
                Encryption: {encryptionOn ? "On (locked at creation)" : "Off (locked at creation)"}
              </p>
              <div className="field-row-stacked" style={{ gap: 6 }}>
                {encryptionOn ? (
                  <button type="button" onClick={() => { setSettingsOpen(false); handleShowKey(); }}>
                    Show encryption key
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => { setSettingsOpen(false); setConfirmAction("password"); }}
                >
                  Change room password
                </button>
                <button type="button" onClick={openMembers}>
                  Manage members
                </button>
                {totpEnabled ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false);
                      setTotpDisabling(true);
                      setTotpCode("");
                    }}
                  >
                    Disable authenticator (2FA)
                  </button>
                ) : (
                  <button type="button" onClick={handleStartTotpSetup}>
                    Enable authenticator (2FA)
                  </button>
                )}
                {encryptionOn ? (
                  <button
                    type="button"
                    onClick={() => { setSettingsOpen(false); setRotateConfirm(true); }}
                  >
                    Rotate encryption key
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => { setSettingsOpen(false); setConfirmAction("clear-messages"); }}
                >
                  Clear all messages
                </button>
                <button
                  type="button"
                  onClick={() => { setSettingsOpen(false); setConfirmAction("delete-room"); }}
                >
                  Delete room
                </button>
              </div>
              <p className="win-hint" title={`Built ${__BUILD_TIME__} UTC`}>
                v{__APP_VERSION__} · Build {__BUILD_LABEL__} · Room: {roomId}
              </p>
              <p className="win-hint" style={{ fontSize: 11, opacity: 0.7 }}>
                Toolbar icons by The Noun Project (thenounproject.com)
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {rotateConfirm ? (
        <ConfirmDialog
          title="Rotate Encryption Key"
          message="This generates a new key and re-encrypts every message and attachment in this room under it. All remaining members will need the new key to read anything. It downloads and re-uploads all media, so it uses bandwidth and may take a while. This cannot be undone."
          confirmLabel="Rotate"
          onConfirm={handleRotateKey}
          onCancel={() => setRotateConfirm(false)}
        />
      ) : null}

      {rotateProgress ? (
        <div className="win-overlay" role="dialog" aria-label="Rotating encryption key">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Rotating key…</div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0 }}>
                {rotateProgress.phase === "fetch"
                  ? "Fetching all messages…"
                  : rotateProgress.phase === "text"
                    ? `Re-encrypting messages (${rotateProgress.done}/${rotateProgress.total})…`
                    : rotateProgress.phase === "media"
                      ? `Re-encrypting media (${rotateProgress.done}/${rotateProgress.total})…`
                      : "Cleaning up old files…"}
              </p>
              <div className="progress-indicator">
                <div
                  className="progress-indicator-bar"
                  style={{
                    width:
                      rotateProgress.total > 0
                        ? `${Math.round((rotateProgress.done / rotateProgress.total) * 100)}%`
                        : "100%",
                  }}
                />
              </div>
              <p className="win-hint" style={{ marginTop: 8 }}>
                Keep this window open. Do not close the page.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {rotateResult ? (
        <ConfirmDialog
          title="Key Rotated — Share the New Key"
          message="The room is now encrypted under a new key. Copy it and share it with every remaining member through a secure channel. They must import it to read the room."
          confirmLabel={rotateCopied ? "Copied!" : "Copy"}
          onConfirm={copyRotatedKey}
          onCancel={() => {
            setRotateResult(null);
            setRotateCopied(false);
          }}
        >
          <div className="sunken-panel" style={{ padding: 8, marginTop: 8, wordBreak: "break-all" }}>
            <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13 }}>
              {rotateResult}
            </pre>
          </div>
          <p className="win-hint" style={{ marginTop: 8 }}>
            Members who don&apos;t get the new key will see encrypted placeholders.
            Messages they sent before importing it stay readable on your device
            via the old-key fallback.
          </p>
        </ConfirmDialog>
      ) : null}

      {membersOpen ? (
        <div className="win-overlay" role="dialog" aria-label="Room members">
          <div className="window win-dialog win-members">
            <div className="title-bar">
              <div className="title-bar-text">Members — {room?.name ?? roomId}</div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" onClick={() => setMembersOpen(false)} />
              </div>
            </div>
            <div className="window-body">
              <p className="win-hint" style={{ marginTop: 0 }}>
                {members.length} member{members.length === 1 ? "" : "s"} in this room.
                Tap a name to view their profile. Removing a member stops them
                from reading new messages — change the room password too so they
                can&apos;t rejoin.
              </p>
              <div className="sunken-panel win-member-list">
                {members.length === 0 ? (
                  <p className="win-hint">No members found.</p>
                ) : null}
                {members.map((member) => {
                  const profile = memberProfiles[member.user_id];
                  const avatar = memberAvatars[member.user_id];
                  const isMe = member.user_id === userId;
                  const isAdminRow = Boolean(room?.admin_user_id === member.user_id);
                  const displayName = profile?.display_name ?? "Unknown";
                  return (
                    <div className="win-member-row" key={member.user_id}>
                      <button
                        type="button"
                        className="win-member-info"
                        disabled={!profile}
                        onClick={() =>
                          profile
                            ? setOpenProfile({ profile, fallbackName: displayName })
                            : undefined
                        }
                      >
                        {avatar ? (
                          <img className="win-avatar" src={avatar} alt="" loading="lazy" />
                        ) : (
                          <span className="win-avatar win-avatar-empty" aria-hidden="true" />
                        )}
                        <span className="win-member-text">
                          <strong>{displayName}</strong>
                          {profile?.user_tag ? (
                            <span className="win-user-tag">{profile.user_tag}</span>
                          ) : null}
                          <span className="win-member-sub">
                            {isAdminRow ? "Admin" : "Member"} · joined{" "}
                            {formatTimestamp(member.joined_at)}
                          </span>
                        </span>
                      </button>
                      {isMe ? (
                        <span className="win-member-self">you</span>
                      ) : (
                        <button
                          type="button"
                          disabled={kickingId === member.user_id}
                          onClick={() => void handleKick(member.user_id)}
                        >
                          {kickingId === member.user_id ? "Removing…" : "Remove"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="win-dialog-actions">
                {isAdmin ? (
                  <button type="button" onClick={openDistribute}>
                    Send New Encryption Key
                  </button>
                ) : null}
                <button type="button" onClick={() => setMembersOpen(false)}>
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {distributeOpen ? (
        <div className="win-overlay" role="dialog" aria-label="Distribute encryption key">
          <div className="window win-dialog win-members">
            <div className="title-bar">
              <div className="title-bar-text">Send New Encryption Key — {room?.name ?? roomId}</div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" onClick={() => setDistributeOpen(false)} />
              </div>
            </div>
            <div className="window-body">
              <p className="win-hint" style={{ marginTop: 0 }}>
                Select members to receive the current room encryption key. Each
                recipient gets a separately encrypted key package — the raw key
                is never stored on the server. Removed members are automatically
                excluded.
              </p>
              <div className="sunken-panel win-member-list">
                {members
                  .filter((m) => m.user_id !== userId)
                  .map((member) => {
                    const profile = memberProfiles[member.user_id];
                    const displayName = profile?.display_name ?? "Unknown";
                    const checked = distributeSelected.has(member.user_id);
                    return (
                      <label key={member.user_id} className="win-member-row win-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDistributeRecipient(member.user_id)}
                        />
                        <span className="win-member-text">
                          <strong>{displayName}</strong>
                          {profile?.user_tag ? (
                            <span className="win-user-tag">{profile.user_tag}</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                {members.filter((m) => m.user_id !== userId).length === 0 ? (
                  <p className="win-hint">No other members in this room.</p>
                ) : null}
              </div>
              <div className="win-dialog-actions">
                <button type="button" onClick={toggleDistributeAll}>
                  {distributeSelected.size === members.filter((m) => m.user_id !== userId).length
                    ? "Deselect All"
                    : "Select All"}
                </button>
                <button
                  type="button"
                  disabled={distributing || distributeSelected.size === 0}
                  onClick={handleDistributeKey}
                >
                  {distributing ? "Sending…" : "Send Key"}
                </button>
                <button type="button" onClick={() => setDistributeOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {invitePwOpen ? (
        <ConfirmDialog
          title="Create Invite"
          message="Enter the room password to include in the invite. Leave it blank if the room has no password."
          confirmLabel="Generate"
          onConfirm={generateInvite}
          onCancel={() => {
            setInvitePwOpen(false);
            setInvitePwDraft("");
          }}
        >
          <div className="field-row-stacked" style={{ width: "100%" }}>
            <label htmlFor="invite-password">Room password:</label>
            <input
              id="invite-password"
              type="text"
              autoComplete="off"
              value={invitePwDraft}
              onChange={(event) => setInvitePwDraft(event.target.value)}
            />
          </div>
        </ConfirmDialog>
      ) : null}

      {inviteText ? (
        <ConfirmDialog
          title="Invite — Copy and Share"
          message="Anyone who pastes this into the Join box can enter the room and read its history."
          confirmLabel={inviteCopied ? "Copied!" : "Copy"}
          onConfirm={copyInvite}
          onCancel={() => setInviteText(null)}
        >
          <div className="sunken-panel" style={{ padding: 8, marginTop: 8, wordBreak: "break-all" }}>
            <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 14 }}>
              {inviteText}
            </pre>
          </div>
          <p className="win-hint" style={{ marginTop: 8 }}>
            Share this through a secure channel. It contains the password and encryption key —
            anyone who has it can read every message in this room.
          </p>
        </ConfirmDialog>
      ) : null}

      {/* TOTP (authenticator app) setup dialog */}
      {totpSetup ? (
        <div className="win-overlay" role="dialog" aria-label="Enable authenticator">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Set Up Authenticator</div>
              <div className="title-bar-controls">
                <button
                  aria-label="Close"
                  type="button"
                  onClick={() => {
                    setTotpSetup(null);
                    setTotpCode("");
                  }}
                />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0 }}>
                Scan this QR code with your authenticator app (Google Authenticator, Authy,
                1Password, etc.).
              </p>
              {totpSetup.qrDataUrl ? (
                <div style={{ textAlign: "center", margin: "8px 0" }}>
                  <img
                    src={totpSetup.qrDataUrl}
                    alt="QR code for authenticator app"
                    width={200}
                    height={200}
                  />
                </div>
              ) : null}
              <p className="win-hint" style={{ marginTop: 0 }}>
                Or enter this secret manually:
              </p>
              <div
                className="sunken-panel"
                style={{ padding: 8, wordBreak: "break-all", textAlign: "center" }}
              >
                <code style={{ fontSize: 14, letterSpacing: 1 }}>
                  {formatSecretForDisplay(totpSetup.secretBase32)}
                </code>
              </div>
              <div className="field-row-stacked" style={{ width: "100%", marginTop: 8 }}>
                <label htmlFor="totp-confirm">Enter the 6-digit code from your app:</label>
                <input
                  id="totp-confirm"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={totpCode}
                  onChange={(event) =>
                    setTotpCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                  }
                />
              </div>
              <p className="win-hint" style={{ marginTop: 0 }}>
                2FA gates who can join the room. The encryption key is not affected — it stays
                exactly as it is.
              </p>
              <div className="win-dialog-actions">
                <button
                  type="button"
                  onClick={handleConfirmTotp}
                  disabled={totpBusy || totpCode.length !== 6}
                >
                  {totpBusy ? "Enabling…" : "Enable"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTotpSetup(null);
                    setTotpCode("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* TOTP disable dialog */}
      {totpDisabling ? (
        <div className="win-overlay" role="dialog" aria-label="Disable authenticator">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Disable Authenticator</div>
              <div className="title-bar-controls">
                <button
                  aria-label="Close"
                  type="button"
                  onClick={() => {
                    setTotpDisabling(false);
                    setTotpCode("");
                  }}
                />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0 }}>
                Enter a current 6-digit code from your authenticator app to confirm.
              </p>
              <div className="field-row-stacked" style={{ width: "100%" }}>
                <label htmlFor="totp-disable">Authenticator code:</label>
                <input
                  id="totp-disable"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={totpCode}
                  onChange={(event) =>
                    setTotpCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                  }
                />
              </div>
              <div className="win-dialog-actions">
                <button
                  type="button"
                  onClick={handleDisableTotp}
                  disabled={totpBusy || totpCode.length !== 6}
                >
                  {totpBusy ? "Disabling…" : "Disable"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTotpDisabling(false);
                    setTotpCode("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

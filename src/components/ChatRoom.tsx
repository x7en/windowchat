import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { CameraModal } from "@/components/CameraModal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { MediaPreviewModal } from "@/components/MediaPreviewModal";
import { WarningDialog } from "@/components/WarningDialog";
import { supabase } from "@/integrations/supabase/client";
import {
  MAX_FILE_BYTES,
  fetchMessages,
  formatFileSize,
  formatTimestamp,
  mediaTypeForFile,
  sendMessage,
  splitLinks,
  uploadChatMedia,
} from "@/lib/chat";
import {
  clearRoomMessages,
  deleteRoom,
  fetchOtherMembersLastRead,
  getRoom,
  markRoomRead,
} from "@/lib/rooms";

import type { ChatMessage, RoomSummary } from "@/types";

interface ChatRoomProps {
  roomId: string;
  userId: string | null;
  screenName: string;
  onSignOut: () => void;
  onChangeName: () => void;
}


function MessageBody({
  message,
  onOpenImage,
}: {
  message: ChatMessage;
  onOpenImage: (message: ChatMessage) => void;
}) {
  return (
    <>
      {message.content ? (
        <p className="win-msg-text">
          {splitLinks(message.content).map((part, index) =>
            part.href ? (
              <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">
                {part.text}
              </a>
            ) : (
              <span key={index}>{part.text}</span>
            ),
          )}
        </p>
      ) : null}

      {message.media_url && message.media_type === "image" ? (
        <button type="button" className="win-thumb" onClick={() => onOpenImage(message)}>
          <img src={message.media_url} alt={message.file_name || "Shared image"} loading="lazy" />
        </button>
      ) : null}

      {message.media_url && message.media_type === "video" ? (
        <video className="win-video" src={message.media_url} controls playsInline preload="metadata" />
      ) : null}

      {message.media_url && message.media_type === "document" ? (
        <a className="win-file-card" href={message.media_url} target="_blank" rel="noopener noreferrer">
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
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [preview, setPreview] = useState<ChatMessage | null>(null);
  const [pinned, setPinned] = useState(true);
  const [unread, setUnread] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [confirmAction, setConfirmAction] = useState<"delete-room" | "clear-messages" | null>(null);
  const [onlineCount, setOnlineCount] = useState(1);
  const [othersLastRead, setOthersLastRead] = useState<string | null>(null);


  const isAdmin = Boolean(userId && room?.admin_user_id === userId);

  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pinnedRef = useRef(true);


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
      if (pinnedRef.current) {
        requestAnimationFrame(scrollToBottom);
      } else {
        setUnread(true);
      }
    } catch {
      setWarning("Could not load messages. Check your connection.");
    }
  }, [roomId, scrollToBottom]);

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

  // Ephemeral presence: who else is currently in this room.
  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel(`presence-${roomId}`, {
      config: { presence: { key: userId } },
    });

    channel
      .on("presence", { event: "sync" }, () => {
        setOnlineCount(Object.keys(channel.presenceState()).length);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          channel.track({ screen_name: screenName, online_at: new Date().toISOString() });
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [roomId, userId, screenName]);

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
      await deleteRoom(roomId);
      onSignOut();
    } catch {
      setWarning("The room could not be deleted. Try again.");
    }
  }

  async function handleClearMessages() {
    setConfirmAction(null);
    try {
      await clearRoomMessages(roomId);
      setMessages([]);
    } catch {
      setWarning("The messages could not be cleared. Try again.");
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
          setMessages((current) =>
            current.some((message) => message.id === incoming.id) ? current : [...current, incoming],
          );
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
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    try {
      await sendMessage({ roomId, senderName: screenName, content: text, mediaType: "text" });
      scrollToBottom();
    } catch {
      setDraft(text);
      setWarning("Message could not be sent. Try again.");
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

    setSending(true);
    try {
      const url = await uploadChatMedia(roomId, file, file.name);
      await sendMessage({
        roomId,
        senderName: screenName,
        content: null,
        mediaUrl: url,
        mediaType: mediaTypeForFile(file),
        fileName: file.name,
        fileSize: file.size,
      });
      scrollToBottom();
    } catch {
      setWarning("Upload failed. Please try again.");
    } finally {
      setSending(false);
    }
  }

  async function handleCapture(blob: Blob) {
    setCameraOpen(false);
    setSending(true);
    try {
      const fileName = `snapshot-${Date.now()}.jpg`;
      const url = await uploadChatMedia(roomId, blob, fileName);
      await sendMessage({
        roomId,
        senderName: screenName,
        content: null,
        mediaUrl: url,
        mediaType: "image",
        fileName,
        fileSize: blob.size,
      });
      scrollToBottom();
    } catch {
      setWarning("The snapshot could not be sent. Try again.");
    } finally {
      setSending(false);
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
                {messages.length === 0 ? (
                  <p className="win-hint">No messages yet. Say hello!</p>
                ) : null}
                {messages.map((message) => {
                  const mine = message.sender_name === screenName;
                  const seen =
                    mine && othersLastRead !== null && othersLastRead >= message.created_at;
                  return (
                    <div key={message.id} className={mine ? "win-msg win-msg-mine" : "win-msg"}>
                      <div className="win-msg-meta">
                        <strong>{message.sender_name}</strong>
                        <span>{formatTimestamp(message.created_at)}</span>
                      </div>
                      <div className="win-bubble">
                        <MessageBody message={message} onOpenImage={setPreview} />
                      </div>
                      {seen ? <div className="win-msg-meta"><span>Seen</span></div> : null}
                    </div>
                  );
                })}

              </div>

              {!pinned && unread ? (
                <button type="button" className="win-new-messages" onClick={scrollToBottom}>
                  New Messages ↓
                </button>
              ) : null}
            </div>

            <form className="win-actionbar" onSubmit={handleSubmit}>
              <input
                type="text"
                value={draft}
                placeholder={`Message as ${screenName}`}
                aria-label="Message"
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="button" onClick={() => fileInputRef.current?.click()} disabled={sending}>
                Attach
              </button>
              <button type="button" onClick={() => setCameraOpen(true)} disabled={sending}>
                Take Snapshot
              </button>
              <button type="submit" disabled={sending || !draft.trim()}>
                Send
              </button>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept="image/*,video/*,.pdf,.doc,.docx,.txt,.zip,.xls,.xlsx,.ppt,.pptx"
                onChange={handleFile}
              />
            </form>
          </div>
        )}

        <div className="status-bar">
          <p className="status-bar-field">Signed in as {screenName}</p>
          <p className="status-bar-field">Room: {roomId}</p>
          <p className="status-bar-field">{messages.length} messages</p>
          <p className="status-bar-field">{onlineCount} online</p>

          <p className="status-bar-field">
            <button type="button" className="win-link" onClick={onChangeName}>
              Change name
            </button>
          </p>
          {isAdmin ? (
            <>
              <p className="status-bar-field">
                <button
                  type="button"
                  className="win-link"
                  onClick={() => setConfirmAction("clear-messages")}
                >
                  Clear all messages
                </button>
              </p>
              <p className="status-bar-field">
                <button
                  type="button"
                  className="win-link"
                  onClick={() => setConfirmAction("delete-room")}
                >
                  Delete room
                </button>
              </p>
            </>
          ) : null}
        </div>

      </div>

      {cameraOpen ? (
        <CameraModal onCapture={handleCapture} onClose={() => setCameraOpen(false)} />
      ) : null}

      {preview?.media_url ? (
        <MediaPreviewModal
          url={preview.media_url}
          fileName={preview.file_name}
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

      {warning ? <WarningDialog message={warning} onClose={() => setWarning(null)} /> : null}

    </div>
  );
}

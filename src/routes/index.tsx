import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CaptchaGate } from "@/components/CaptchaGate";
import { ChatRoom } from "@/components/ChatRoom";
import { LoginModal } from "@/components/LoginModal";
import { PolarisDashboard } from "@/components/PolarisDashboard";
import { ScreenNameDialog } from "@/components/ScreenNameDialog";
import { supabase } from "@/integrations/supabase/client";
import { isCaptchaEnabled } from "@/lib/captcha";
import { ensureAnonSession, getRoom, isRoomMember, isSiteAdminRoom } from "@/lib/rooms";

const ROOM_KEY = "retro-chat-room";
const NAME_KEY = "retro-chat-name";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "WindowChat — Retro Windows 98 Chat Rooms" },
      {
        name: "description",
        content:
          "WindowChat is a Windows 98 style chatroom with private password-protected rooms, realtime messages, photos, files and camera snapshots.",
      },
      { property: "og:title", content: "WindowChat — Retro Windows 98 Chat Rooms" },
      {
        property: "og:description",
        content:
          "Create or join private retro chat rooms with realtime messaging, file sharing and camera snapshots.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  const [ready, setReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [screenName, setScreenName] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [siteAdmin, setSiteAdmin] = useState(false);
  const [roomDisplayName, setRoomDisplayName] = useState("");
  // M-4: CAPTCHA gate before anonymous session creation.
  const [captchaPending, setCaptchaPending] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);

  // Start a session, then trust a remembered room only if this session is
  // still a member of it. A replaced anonymous session keeps the handle but
  // must join again, so the old room ID is dropped rather than reopened.
  useEffect(() => {
    let active = true;

    async function restore() {
      // Check for an existing session first — if we already have one,
      // skip the CAPTCHA gate entirely.
      const { data: existing } = await supabase.auth.getSession();
      if (existing.session?.user?.id) {
        if (!active) return;
        await finishRestore(existing.session.user.id);
        return;
      }

      // No existing session — check if CAPTCHA is required.
      if (isCaptchaEnabled() && !captchaToken) {
        if (active) setCaptchaPending(true);
        return; // Wait for CAPTCHA completion before creating session.
      }

      // CAPTCHA verified (or not required) — create the anonymous session.
      let id: string | null = null;
      try {
        id = await ensureAnonSession();
      } catch {
        id = null;
      }
      if (!active) return;
      await finishRestore(id);
    }

    async function finishRestore(id: string | null) {
      const remembered = localStorage.getItem(ROOM_KEY);
      let validRoom: string | null = null;
      if (remembered && id) {
        try {
          validRoom = (await isRoomMember(remembered)) ? remembered : null;
        } catch {
          validRoom = null;
        }
      }
      if (!active) return;

      if (remembered && !validRoom) localStorage.removeItem(ROOM_KEY);
      setUserId(id);
      setRoomId(validRoom);
      setScreenName(localStorage.getItem(NAME_KEY));
      setReady(true);

      if (validRoom) {
        try {
          const isAdmin = await isSiteAdminRoom(validRoom);
          if (!active) return;
          setSiteAdmin(isAdmin);
          if (isAdmin) {
            const room = await getRoom(validRoom);
            if (active) setRoomDisplayName(room?.name ?? validRoom);
          }
        } catch {
          // If the check fails, render as a regular chat room.
        }
      }
    }

    void restore();
    return () => {
      active = false;
    };
  }, [captchaToken]);

  if (captchaPending && !captchaToken) {
    return (
      <div className="desktop">
        <CaptchaGate
          onVerified={() => {
            setCaptchaPending(false);
            setCaptchaToken("verified");
          }}
        />
      </div>
    );
  }

  if (!ready) {
    return <div className="desktop" />;
  }

  // Profile first: you say who you are before creating or joining a room.
  if (!screenName) {
    return (
      <main className="desktop-main">
        <h1 className="sr-only">Choose your screen name</h1>
        <ScreenNameDialog
          userId={userId}
          onSubmit={(name) => {
            localStorage.setItem(NAME_KEY, name);
            setScreenName(name);
          }}
        />
      </main>
    );
  }

  function signOut() {
    localStorage.removeItem(ROOM_KEY);
    setRoomId(null);
    setSiteAdmin(false);
    setRoomDisplayName("");
  }

  // After a successful join, check whether the room is the POLARIS admin
  // room and fetch its display name for the dashboard title.
  async function handleRoomJoin(id: string) {
    localStorage.setItem(ROOM_KEY, id);
    setRoomId(id);
    setSiteAdmin(false);
    setRoomDisplayName("");
    try {
      const isAdmin = await isSiteAdminRoom(id);
      setSiteAdmin(isAdmin);
      if (isAdmin) {
        const room = await getRoom(id);
        setRoomDisplayName(room?.name ?? id);
      }
    } catch {
      // Render as a regular chat room.
    }
  }

  if (!roomId) {
    return (
      <main className="desktop-main">
        <h1 className="sr-only">Windows 98 retro chatroom</h1>
        {editingProfile ? (
          <ScreenNameDialog
            userId={userId}
            onCancel={() => setEditingProfile(false)}
            onSubmit={(name) => {
              localStorage.setItem(NAME_KEY, name);
              setScreenName(name);
              setEditingProfile(false);
            }}
          />
        ) : (
          <LoginModal onEditProfile={() => setEditingProfile(true)} onSuccess={handleRoomJoin} />
        )}
      </main>
    );
  }

  // POLARIS admin room → render the dashboard with dual TOTP settings.
  if (siteAdmin) {
    return (
      <main className="desktop-main">
        <h1 className="sr-only">POLARIS site administration</h1>
        <PolarisDashboard
          roomId={roomId}
          roomName={roomDisplayName || roomId}
          onSignOut={signOut}
        />
      </main>
    );
  }

  return (
    <main className="desktop-main">
      <h1 className="sr-only">Chatroom {roomId}</h1>
      <ChatRoom
        key={roomId}
        roomId={roomId}
        userId={userId}
        screenName={screenName}
        onSignOut={signOut}
        onChangeName={() => {
          localStorage.removeItem(NAME_KEY);
          setScreenName(null);
        }}
      />
    </main>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { ChatRoom } from "@/components/ChatRoom";
import { LoginModal } from "@/components/LoginModal";
import { ScreenNameDialog } from "@/components/ScreenNameDialog";
import { SiteAdminDashboard } from "@/components/SiteAdminDashboard";
import { ensureAnonSession, isRoomMember, isSiteAdminRoom } from "@/lib/rooms";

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
  const [siteAdmin, setSiteAdmin] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);

  // Start a session, then trust a remembered room only if this session is
  // still a member of it. A replaced anonymous session keeps the handle but
  // must join again, so the old room ID is dropped rather than reopened.
  useEffect(() => {
    let active = true;

    async function restore() {
      let id: string | null = null;
      try {
        id = await ensureAnonSession();
      } catch {
        // Offline or a rejected session: fall back to the profile screen and
        // let the next visit retry instead of wedging the app.
        id = null;
      }
      if (!active) return;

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
    }

    void restore();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!roomId) {
      setSiteAdmin(false);
      return;
    }
    isSiteAdminRoom(roomId)
      .then((value) => {
        if (active) setSiteAdmin(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [roomId]);

  function signOut() {
    localStorage.removeItem(ROOM_KEY);
    setRoomId(null);
    setSiteAdmin(false);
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
          <LoginModal
            onEditProfile={() => setEditingProfile(true)}
            onSuccess={(id) => {
              localStorage.setItem(ROOM_KEY, id);
              setRoomId(id);
            }}
          />
        )}
      </main>
    );
  }

  if (siteAdmin) {
    return (
      <main className="desktop-main">
        <h1 className="sr-only">Site administration</h1>
        <SiteAdminDashboard roomName={roomId} onSignOut={signOut} />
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

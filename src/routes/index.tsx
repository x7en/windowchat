import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { ChatRoom } from "@/components/ChatRoom";
import { LoginModal } from "@/components/LoginModal";
import { ScreenNameDialog } from "@/components/ScreenNameDialog";

const SESSION_KEY = "retro-chat-room";
const NAME_KEY = "retro-chat-name";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Win98 Chatroom — Retro Realtime Chat" },
      {
        name: "description",
        content:
          "A password-protected Windows 98 style chatroom with realtime messages, file sharing and in-app camera snapshots.",
      },
      { property: "og:title", content: "Win98 Chatroom — Retro Realtime Chat" },
      {
        property: "og:description",
        content:
          "Log on to a nostalgic Windows 98 chatroom: realtime messages, media sharing and privacy-first snapshots.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [ready, setReady] = useState(false);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [screenName, setScreenName] = useState<string | null>(null);

  useEffect(() => {
    setRoomId(sessionStorage.getItem(SESSION_KEY));
    setScreenName(localStorage.getItem(NAME_KEY));
    setReady(true);
  }, []);

  if (!ready) {
    return <div className="desktop" />;
  }

  if (!roomId) {
    return (
      <main className="desktop-main">
        <h1 className="sr-only">Windows 98 retro chatroom</h1>
        <LoginModal
          onSuccess={(id) => {
            sessionStorage.setItem(SESSION_KEY, id);
            setRoomId(id);
          }}
        />
      </main>
    );
  }

  if (!screenName) {
    return (
      <main className="desktop-main">
        <h1 className="sr-only">Choose your screen name</h1>
        <ScreenNameDialog
          onSubmit={(name) => {
            localStorage.setItem(NAME_KEY, name);
            setScreenName(name);
          }}
        />
      </main>
    );
  }

  return (
    <main className="desktop-main">
      <h1 className="sr-only">Chatroom {roomId}</h1>
      <ChatRoom
        roomId={roomId}
        screenName={screenName}
        onSignOut={() => {
          sessionStorage.removeItem(SESSION_KEY);
          setRoomId(null);
        }}
        onChangeName={() => {
          localStorage.removeItem(NAME_KEY);
          setScreenName(null);
        }}
      />
    </main>
  );
}

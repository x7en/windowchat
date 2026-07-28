import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { verifyRoomPassword } from "./room-auth.server";

export const loginToRoom = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({
        roomId: z.string().trim().min(1).max(64),
        password: z.string().min(1).max(200),
      })
      .parse(data),
  )
  .handler(async ({ data }) => verifyRoomPassword(data.roomId, data.password));

// The pre-flight check for a message send, kept separate from the Supabase
// client so it can be tested without a browser or a network.

/** Maximum message length in characters. Prevents abuse and storage bloat. */
export const MAX_MESSAGE_LENGTH = 10_000;

export type SendCheckInput = {
  /** True when the room is encrypted, so the payload must be encrypted. */
  encrypted?: boolean;
  /** The room key this device holds, if any. */
  hasKey: boolean;
  /** Caption text, if the user typed one. */
  content?: string | null;
  /** Storage path of an attachment, if one was uploaded. */
  mediaPath?: string | null;
};

export class SendError extends Error {}

/**
 * Throws when a message cannot be sent safely.
 *
 * An attachment carries its payload in storage and may have no caption, so the
 * text field being empty is only fatal when there is no media either. A missing
 * key IS fatal for an encrypted room: sending then would store plaintext.
 */
export function assertSendable(input: SendCheckInput): void {
  const hasMedia = Boolean(input.mediaPath);

  // Enforce message length limit on the caption / text content.
  if (input.content && input.content.length > MAX_MESSAGE_LENGTH) {
    throw new SendError(
      `Message is too long (max ${MAX_MESSAGE_LENGTH.toLocaleString()} characters).`,
    );
  }

  if (input.encrypted !== false) {
    if (!input.hasKey) {
      throw new SendError(
        "This device is missing the room's encryption key, so it can't send messages.",
      );
    }
    if (!input.content && !hasMedia) {
      throw new SendError("There is nothing to send.");
    }
    return;
  }

  // Unencrypted rooms still need something to actually send.
  if (!input.content && !hasMedia) {
    throw new SendError("There is nothing to send.");
  }
}

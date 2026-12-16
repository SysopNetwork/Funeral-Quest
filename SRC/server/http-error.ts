// 26.11.25.4 10:42PM
/** An error whose message is safe to show the player (everything else becomes a generic 500). */
export class HttpError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
  }
}

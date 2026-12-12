/** Errors whose message is safe and useful to show to the user. */
export class UserError extends Error {
  constructor(message: string, readonly code: string = 'user_error') {
    super(message)
    this.name = 'UserError'
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

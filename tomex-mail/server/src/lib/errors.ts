/** An error whose message is written for the person using Tomex and is safe to show. */
export class AppError extends Error {
  status: number;
  code: string;
  field?: string;
  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}
export const notFound = (what = 'That item') => new AppError(404, 'not_found', `${what} no longer exists.`);

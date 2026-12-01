// Account rules shared by the server (enforcement) and the CEF form (hints only, never trusted).

export const LOGIN_MIN_LENGTH = 3;
export const LOGIN_MAX_LENGTH = 20;
export const LOGIN_PATTERN = /^[A-Za-z0-9_]+$/;

export const PASSWORD_MIN_LENGTH = 8;
// bcrypt silently ignores everything after 72 bytes, so longer passwords are rejected instead.
export const PASSWORD_MAX_BYTES = 72;

export type AuthErrorCode =
  | 'invalid_login'
  | 'invalid_password'
  | 'login_taken'
  | 'wrong_credentials'
  | 'too_many_attempts'
  | 'already_online'
  | 'already_authenticated'
  | 'busy'
  | 'banned';

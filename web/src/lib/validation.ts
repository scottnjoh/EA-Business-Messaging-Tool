/** Small, dependency-free input validators shared by the forms. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(email: string): string | null {
  const v = email.trim();
  if (!v) return 'Enter your work email.';
  if (v.length > 254 || !EMAIL_RE.test(v)) return 'That doesn’t look like an email address.';
  return null;
}

/**
 * Password rule: at least 6 characters, with a capital letter, a small letter and a number.
 * (Set the same rule in Supabase: Authentication -> Providers -> Email.)
 */
export function validateNewPassword(pw: string): string | null {
  if (pw.length < 6) return 'Use at least 6 characters.';
  if (pw.length > 72) return 'Use 72 characters or fewer.';
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw)) return 'Include a capital letter, a small letter and a number.';
  return null;
}

export function validateName(name: string): string | null {
  const v = name.trim();
  if (!v) return 'Enter your name.';
  if (v.length > 80) return 'Keep it under 80 characters.';
  return null;
}

/** Optional short text field (title, department, status). */
export function validateShort(v: string, max = 80): string | null {
  return v.trim().length > max ? `Keep it under ${max} characters.` : null;
}

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function validateAvatar(file: File): string | null {
  if (!AVATAR_TYPES.includes(file.type)) return 'Use a PNG, JPG or WebP image.';
  if (file.size > AVATAR_MAX_BYTES) return 'Photos must be 2 MB or smaller.';
  return null;
}

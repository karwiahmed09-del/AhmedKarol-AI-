import { compare, hash } from "bcryptjs";

/**
 * BidLens stores credentials using bcrypt so Supabase GoTrue bcrypt hashes
 * can be imported without asking existing users to change their passwords.
 * bcryptjs is a pure-JavaScript implementation compatible with Workers.
 */
export async function hashPassword(password: string): Promise<string> {
  return hash(password, 10);
}

export async function verifyPassword(input: {
  password: string;
  hash: string;
}): Promise<boolean> {
  const stored = input.hash;
  if (!/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(stored)) return false;
  try {
    return await compare(input.password, stored);
  } catch {
    return false;
  }
}

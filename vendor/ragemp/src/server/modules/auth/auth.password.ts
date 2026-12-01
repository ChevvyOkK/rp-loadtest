import bcrypt from 'bcryptjs';

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

// bcryptjs is pure JS: native bcrypt/argon2 would need a compiled addon matching RAGE MP's embedded Node.
// Its async API hashes in small chunks between event loop ticks, so other players' events keep flowing.
export function createBcryptHasher(rounds: number): PasswordHasher {
  return {
    hash: (password) => bcrypt.hash(password, rounds),
    verify: (password, hash) => bcrypt.compare(password, hash),
  };
}

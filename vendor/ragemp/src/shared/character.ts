// Character rules shared by the server (enforcement) and the creator UI (slider ranges, hints).

export const NAME_PATTERN = /^[A-Z][a-z]{1,15}$/;

export const GENDERS = ['male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];

export interface Appearance {
  father: number;
  mother: number;
  /** 0..100: how much the face takes after the father. */
  similarity: number;
  /** 0..100: how much the skin tone takes after the father. */
  skinTone: number;
  hair: number;
  hairColor: number;
  eyeColor: number;
}

// Inclusive bounds. Parents are GTA head blend faces; hair is limited to the base game styles
// that exist for both genders.
export const APPEARANCE_LIMITS: Record<keyof Appearance, { min: number; max: number }> = {
  father: { min: 0, max: 45 },
  mother: { min: 0, max: 45 },
  similarity: { min: 0, max: 100 },
  skinTone: { min: 0, max: 100 },
  hair: { min: 0, max: 22 },
  hairColor: { min: 0, max: 63 },
  eyeColor: { min: 0, max: 31 },
};

export interface CharacterDraft {
  firstName: string;
  lastName: string;
  gender: Gender;
  appearance: Appearance;
}

export type CharacterErrorCode = 'invalid_name' | 'name_taken' | 'already_has_character' | 'busy';

export const MONEY_KINDS = ['cash', 'bank'] as const;
export type MoneyKind = (typeof MONEY_KINDS)[number];

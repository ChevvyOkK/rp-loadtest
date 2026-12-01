import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { ITEM_KEYS, type ItemKey } from '../vendor/ragemp/src/shared/items';

export const ACTION_NAMES = [
  'transfer',
  'deposit',
  'withdraw',
  'shop_buy',
  'inventory_move',
  'inventory_give',
  'history',
  'report',
  'relogin',
] as const;
export type ActionName = (typeof ACTION_NAMES)[number];

export interface Range {
  min: number;
  max: number;
}

export interface Step {
  action: ActionName;
  weight: number;
  /** transfer, deposit, withdraw. */
  amount: Range;
  /** shop_buy. */
  item: ItemKey;
}

export interface Thresholds {
  /** Share of failed operations (exceptions, not business rejections), 0..1. */
  maxErrorRate?: number;
  /** Over completed operations other than login: login is bcrypt-bound by design. */
  maxP95Ms?: number;
  maxP99Ms?: number;
}

export interface Scenario {
  name: string;
  description: string;
  players: number;
  rampUpSec: number;
  durationSec: number;
  thinkTimeMs: Range;
  bcryptRounds: number;
  thresholds: Thresholds;
  steps: Step[];
}

export class ScenarioError extends Error {}

const DEFAULT_AMOUNT: Range = { min: 1, max: 100 };

export function parseScenario(text: string, source = 'scenario'): Scenario {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    throw new ScenarioError(`${source}: invalid YAML: ${(err as Error).message}`);
  }
  const doc = asObject(raw, source, source);

  const steps = asArray(doc.actions, 'actions', source).map((entry, i) =>
    parseStep(entry, `actions[${i}]`, source),
  );
  if (steps.length === 0) throw new ScenarioError(`${source}: actions must not be empty`);
  if (steps.every((step) => step.weight === 0)) throw new ScenarioError(`${source}: all weights are 0`);

  const thresholds = asObject(doc.thresholds ?? {}, 'thresholds', source);
  return {
    name: asString(doc.name, 'name', source),
    description: doc.description === undefined ? '' : asString(doc.description, 'description', source),
    players: asNumber(doc.players ?? 1000, 'players', source, { min: 1, integer: true }),
    rampUpSec: asNumber(doc.rampUpSec ?? 0, 'rampUpSec', source, { min: 0 }),
    durationSec: asNumber(doc.durationSec, 'durationSec', source, { min: 0.1 }),
    thinkTimeMs: asRange(doc.thinkTimeMs ?? [0, 0], 'thinkTimeMs', source, 0),
    bcryptRounds: asNumber(doc.bcryptRounds ?? 10, 'bcryptRounds', source, {
      min: 4,
      max: 15,
      integer: true,
    }),
    thresholds: {
      maxErrorRate: optionalNumber(thresholds.maxErrorRate, 'thresholds.maxErrorRate', source, 0, 1),
      maxP95Ms: optionalNumber(thresholds.maxP95Ms, 'thresholds.maxP95Ms', source, 0),
      maxP99Ms: optionalNumber(thresholds.maxP99Ms, 'thresholds.maxP99Ms', source, 0),
    },
    steps,
  };
}

export function loadScenario(path: string): Scenario {
  return parseScenario(readFileSync(path, 'utf8'), path);
}

function parseStep(entry: unknown, path: string, source: string): Step {
  const step = asObject(entry, path, source);
  const action = step.action;
  if (typeof action !== 'string' || !(ACTION_NAMES as readonly string[]).includes(action)) {
    throw new ScenarioError(`${source}: ${path}.action must be one of ${ACTION_NAMES.join(', ')}`);
  }
  const item = step.item === undefined ? 'water' : step.item;
  if (typeof item !== 'string' || !(ITEM_KEYS as readonly string[]).includes(item)) {
    throw new ScenarioError(`${source}: ${path}.item must be one of ${ITEM_KEYS.join(', ')}`);
  }
  return {
    action: action as ActionName,
    weight: asNumber(step.weight ?? 1, `${path}.weight`, source, { min: 0 }),
    amount: step.amount === undefined ? DEFAULT_AMOUNT : asRange(step.amount, `${path}.amount`, source, 1),
    item: item as ItemKey,
  };
}

function asObject(value: unknown, path: string, source: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ScenarioError(`${source}: ${path} must be a mapping`);
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, path: string, source: string): unknown[] {
  if (!Array.isArray(value)) throw new ScenarioError(`${source}: ${path} must be a list`);
  return value;
}

function asString(value: unknown, path: string, source: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ScenarioError(`${source}: ${path} must be a non-empty string`);
  }
  return value;
}

function asNumber(
  value: unknown,
  path: string,
  source: string,
  { min, max, integer }: { min?: number; max?: number; integer?: boolean } = {},
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ScenarioError(`${source}: ${path} must be a number`);
  }
  if (integer && !Number.isInteger(value)) throw new ScenarioError(`${source}: ${path} must be an integer`);
  if (min !== undefined && value < min) throw new ScenarioError(`${source}: ${path} must be >= ${min}`);
  if (max !== undefined && value > max) throw new ScenarioError(`${source}: ${path} must be <= ${max}`);
  return value;
}

function optionalNumber(
  value: unknown,
  path: string,
  source: string,
  min: number,
  max?: number,
): number | undefined {
  return value === undefined ? undefined : asNumber(value, path, source, { min, max });
}

// A range is written as [min, max]; a single number means a fixed value.
function asRange(value: unknown, path: string, source: string, min: number): Range {
  if (typeof value === 'number') {
    const fixed = asNumber(value, path, source, { min, integer: true });
    return { min: fixed, max: fixed };
  }
  const pair = asArray(value, path, source);
  if (pair.length !== 2) throw new ScenarioError(`${source}: ${path} must be [min, max]`);
  const range = {
    min: asNumber(pair[0], `${path}[0]`, source, { min, integer: true }),
    max: asNumber(pair[1], `${path}[1]`, source, { min, integer: true }),
  };
  if (range.min > range.max) throw new ScenarioError(`${source}: ${path} has min > max`);
  return range;
}

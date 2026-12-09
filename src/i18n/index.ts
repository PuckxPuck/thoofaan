import type { Locale } from "./config";
import { bn } from "./bn";
import { dv } from "./dv";
import { en, type Dictionary } from "./en";
import { hi } from "./hi";
import { ne } from "./ne";
import { si } from "./si";

const DICTIONARIES: Record<Locale, Dictionary> = { en, dv, bn, hi, si, ne };

export function getDictionary(locale: Locale): Dictionary {
  return DICTIONARIES[locale];
}

export type { Dictionary };

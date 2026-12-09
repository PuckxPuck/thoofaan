import { Phone } from "lucide-react";
import type { Dictionary } from "@/i18n";
import { EMERGENCY_NUMBERS } from "@/lib/sources";

export function Safety({ t }: { t: Dictionary }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="rounded-xl border border-line bg-surface">
        <h3 className="border-b border-line px-4 py-3 text-sm font-semibold">{t.safety.numbers}</h3>
        <ul>
          {EMERGENCY_NUMBERS.map((n) => (
            <li key={n.number} className="border-b border-line last:border-0">
              <a href={`tel:${n.number}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2">
                <span className="text-sm text-ink">{n.label}</span>
                <span className="inline-flex items-center gap-2 text-lg font-semibold tnum ltr-nums">
                  <Phone className="size-4 text-ink-3" aria-hidden="true" />
                  {n.number}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-xl border border-line bg-surface">
        <h3 className="border-b border-line px-4 py-3 text-sm font-semibold">{t.safety.prepare}</h3>
        <ol className="list-decimal space-y-2 py-3 ps-9 pe-4 text-[15px] leading-snug text-ink marker:text-ink-3">
          {t.safety.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}

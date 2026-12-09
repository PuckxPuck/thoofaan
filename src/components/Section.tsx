import type { ReactNode } from "react";

type Props = {
  id: string;
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function Section({ id, title, meta, children, className = "" }: Props) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`scroll-mt-20 ${className}`}>
      <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
        <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {meta && <div className="min-w-0 text-2xs text-ink-3 tnum sm:text-end">{meta}</div>}
      </div>
      {children}
    </section>
  );
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-line bg-surface ${className}`}>{children}</div>;
}

export function Unavailable({ text }: { text: string }) {
  return <p className="px-4 py-6 text-sm text-ink-3">{text}</p>;
}

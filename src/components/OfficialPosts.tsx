"use client";

import { ArrowUpRight, Repeat2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePrefersDark } from "@/hooks/usePrefersDark";
import { usePosts } from "@/hooks/useLiveData";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { formatRelative } from "@/lib/format";
import { OFFICIAL_ACCOUNTS } from "@/lib/sources";
import { Unavailable } from "./Section";

const THAANA = /[ހ-޿]/;
const WIDGET_SCRIPT = "https://platform.twitter.com/widgets.js";
const EMBED_CHECK_MS = 8000;
const EMBED_MIN_HEIGHT = 60;

type Twttr = { widgets?: { load(el?: HTMLElement): void } };

// X's own timeline widget, loaded only when the visitor asks, in their browser rather than our server.
function XEmbed({ handle, t }: { handle: string; t: Dictionary }) {
  const [shown, setShown] = useState(false);
  const [empty, setEmpty] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const dark = usePrefersDark();

  useEffect(() => {
    if (!shown || !container.current) return;
    const el = container.current;
    const twttr = (window as unknown as { twttr?: Twttr }).twttr;
    if (twttr?.widgets) {
      twttr.widgets.load(el);
      return;
    }
    const script = document.createElement("script");
    script.src = WIDGET_SCRIPT;
    script.async = true;
    document.body.appendChild(script);
  }, [shown, handle, dark]);

  // X often returns an empty widget to signed-out visitors; say so instead of leaving a blank space.
  useEffect(() => {
    if (!shown) return;
    const id = setTimeout(() => {
      const frame = container.current?.querySelector("iframe");
      setEmpty(!frame || frame.getBoundingClientRect().height < EMBED_MIN_HEIGHT);
    }, EMBED_CHECK_MS);
    return () => clearTimeout(id);
  }, [shown, handle]);

  if (!shown) {
    return (
      <div className="px-4 py-3">
        <button type="button" onClick={() => setShown(true)} className="rounded-md border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-surface-2">
          {t.posts.showX}
        </button>
        <p className="mt-1.5 text-2xs text-ink-3">{t.posts.xNote}</p>
      </div>
    );
  }
  return (
    <div ref={container} key={`${handle}-${dark}`} className="px-2 py-2">
      {empty && <p className="px-2 py-2 text-2xs text-ink-3">{t.posts.xEmpty}</p>}
      <a className="twitter-timeline" data-theme={dark ? "dark" : "light"} data-chrome="noheader nofooter transparent" data-height="520" href={`https://twitter.com/${handle}`}>
        @{handle}
      </a>
    </div>
  );
}

function PostList({ handle, locale, t }: { handle: string; locale: Locale; t: Dictionary }) {
  const { data } = usePosts(handle);
  if (!data) return <div className="h-48 animate-pulse bg-surface-2/40" aria-busy="true" />;
  if (!data.ok || data.posts.length === 0) {
    return (
      <>
        <Unavailable text={t.common.unavailable} />
        <XEmbed key={handle} handle={handle} t={t} />
      </>
    );
  }

  return (
    <>
    {data.via === "site" && data.siteName && (
      <p className="border-b border-line px-4 py-2 text-2xs text-ink-3">{t.posts.fromSite.replace("{site}", data.siteName)}</p>
    )}
    <ul>
      {data.posts.map((post) => {
        const dhivehi = THAANA.test(post.text);
        return (
          <li key={post.id} className="border-b border-line last:border-0">
            <a href={post.url} target="_blank" rel="noopener noreferrer" className="block px-4 py-3 hover:bg-surface-2">
              <span className="flex items-center justify-between gap-3 text-2xs text-ink-3">
                <span className="inline-flex items-center gap-1">
                  {post.repostOf && (
                    <>
                      <Repeat2 className="size-3.5" aria-hidden="true" />@{post.repostOf}
                    </>
                  )}
                </span>
                <span className="tnum whitespace-nowrap">{formatRelative(post.published, locale)}</span>
              </span>
              <span
                className={`mt-1 block whitespace-pre-line text-[15px] leading-snug text-ink ${dhivehi ? "font-[family-name:var(--font-script)]" : ""}`}
                dir={dhivehi ? "rtl" : "ltr"}
                lang={dhivehi ? "dv" : "en"}
              >
                {post.text}
              </span>
              {post.images.length > 0 && (
                <span className={`mt-2.5 grid gap-1.5 ${post.images.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                  {post.images.map((img) => (
                    // eslint-disable-next-line @next/next/no-img-element -- remote X media, served as-is
                    <img
                      key={img.url}
                      src={img.url}
                      alt={img.alt ?? ""}
                      width={img.width}
                      height={img.height}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-auto w-full rounded-lg border border-line bg-surface-2"
                    />
                  ))}
                </span>
              )}
            </a>
          </li>
        );
      })}
    </ul>
    {data.via === "site" && <XEmbed key={handle} handle={handle} t={t} />}
    </>
  );
}

export function OfficialPosts({ locale, t }: { locale: Locale; t: Dictionary }) {
  const [handle, setHandle] = useState(OFFICIAL_ACCOUNTS[0].handle);

  return (
    <div className="rounded-xl border border-line bg-surface">
      <div role="tablist" aria-label={t.posts.title} className="flex gap-1 overflow-x-auto border-b border-line p-1.5">
        {OFFICIAL_ACCOUNTS.map((a) => (
          <button
            key={a.handle}
            role="tab"
            type="button"
            aria-selected={handle === a.handle}
            onClick={() => setHandle(a.handle)}
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium ${handle === a.handle ? "bg-surface-2 text-ink" : "text-ink-3 hover:text-ink"}`}
          >
            {a.name}
          </button>
        ))}
      </div>
      <div key={handle} role="tabpanel" className="max-h-[560px] overflow-y-auto">
        <PostList handle={handle} locale={locale} t={t} />
      </div>
      <a
        href={`https://x.com/${handle}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-sm text-ink-2 hover:text-ink"
      >
        <span>@{handle}</span>
        <span className="inline-flex items-center gap-1">
          {t.posts.open}
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </span>
      </a>
    </div>
  );
}

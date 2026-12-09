import { notFound } from "next/navigation";
import { Tracker } from "@/components/Tracker";
import { getDictionary } from "@/i18n";
import { isLocale } from "@/i18n/config";

const SITE = "https://thoofaan.com";

export default async function Page({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const t = getDictionary(lang);
  const url = lang === "en" ? SITE : `${SITE}/${lang}`;
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": `${SITE}/#website`, url: SITE, name: "Thoofaan", alternateName: ["Thoofan", "Cyclone Kaani tracker"] },
      {
        "@type": "WebPage",
        url,
        name: t.meta.title,
        description: t.meta.description,
        inLanguage: lang,
        isPartOf: { "@id": `${SITE}/#website` },
        keywords: t.meta.keywords.join(", "),
        about: [
          { "@type": "Thing", name: "Cyclone Kaani" },
          { "@type": "Country", name: "Maldives" },
        ],
      },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }} />
      <h1 className="sr-only">{t.meta.heading}</h1>
      <Tracker locale={lang} />
    </>
  );
}

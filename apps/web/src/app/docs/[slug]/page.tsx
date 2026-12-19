import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import {
  DOCS_LEGACY_SLUGS,
  DOCS_PAGES,
  DOCS_SLUGS,
  type DocsSlug,
} from "@/components/docs/docs-pages";

type Params = Promise<{ slug: string }>;

export function generateStaticParams() {
  return DOCS_SLUGS.filter((slug) => slug !== "introduction").map((slug) => ({
    slug,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { slug } = await params;
  const legacy = DOCS_LEGACY_SLUGS[slug as keyof typeof DOCS_LEGACY_SLUGS];
  const page = DOCS_PAGES[(legacy ?? slug) as DocsSlug];
  if (!page) {
    return { title: "Documentación" };
  }
  return { title: page.title, description: page.description };
}

export default async function DocsSlugPage({ params }: { params: Params }) {
  const { slug } = await params;
  const legacy = DOCS_LEGACY_SLUGS[slug as keyof typeof DOCS_LEGACY_SLUGS];
  if (legacy) {
    redirect(legacy === "introduction" ? "/docs" : `/docs/${legacy}`);
  }
  if (slug === "introduction" || !(slug in DOCS_PAGES)) {
    notFound();
  }
  const { Content } = DOCS_PAGES[slug as DocsSlug];
  return <Content />;
}

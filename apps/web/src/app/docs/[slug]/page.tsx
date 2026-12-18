import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  DOCS_PAGES,
  DOCS_SLUGS,
  type DocsSlug,
} from "@/components/docs/docs-pages";

type Params = Promise<{ slug: string }>;

export function generateStaticParams() {
  return DOCS_SLUGS.filter((slug) => slug !== "introduccion").map((slug) => ({
    slug,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = DOCS_PAGES[slug as DocsSlug];
  if (!page) {
    return { title: "Documentación" };
  }
  return { title: page.title, description: page.description };
}

export default async function DocsSlugPage({ params }: { params: Params }) {
  const { slug } = await params;
  if (slug === "introduccion" || !(slug in DOCS_PAGES)) {
    notFound();
  }
  const { Content } = DOCS_PAGES[slug as DocsSlug];
  return <Content />;
}

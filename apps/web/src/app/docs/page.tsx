import type { Metadata } from "next";
import { DOCS_PAGES } from "@/components/docs/docs-pages";

export const metadata: Metadata = {
  title: "Introducción",
  description:
    "Guía de Onevid: catálogo, reproductor, debrid, Live TV, PWA sin conexión, addons, protocolo y SDK.",
};

export default function DocsIndexPage() {
  const { Content } = DOCS_PAGES.introduction;
  return <Content />;
}

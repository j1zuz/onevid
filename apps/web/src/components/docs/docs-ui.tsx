import * as React from "react";
import Link from "next/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table";

const LINK_CLASS =
  "font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground";

export function DocsLink({
  children,
  href,
}: {
  children: React.ReactNode;
  href: string;
}) {
  return (
    <a
      className={LINK_CLASS}
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
    </a>
  );
}

export function InlineCode({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-md border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-[0.82em] text-foreground">
      {children}
    </code>
  );
}

export function DocsInternalLink({
  children,
  href,
}: {
  children: React.ReactNode;
  href: string;
}) {
  return (
    <Link className={LINK_CLASS} href={href}>
      {children}
    </Link>
  );
}

export function DocsSubheading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="pt-2 font-serif text-[20px] font-medium tracking-tight text-foreground">
      {children}
    </h2>
  );
}

export function CodeBlock({ children }: { children: React.ReactNode }) {
  return (
    <pre className="overflow-x-auto rounded-xl border border-border/80 bg-card/50 p-4 font-mono text-[12px] leading-6 text-foreground/90">
      <code>{children}</code>
    </pre>
  );
}

export function DocsArticle({
  badges,
  children,
  title,
}: {
  badges?: React.ReactNode;
  children: React.ReactNode;
  title: string;
}) {
  return (
    <article>
      {badges ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">{badges}</div>
      ) : null}
      <h1 className="font-serif text-[32px] leading-tight font-medium tracking-tight text-foreground">
        {title}
      </h1>
      <div className="mt-4 space-y-5 text-[15px] leading-7 text-muted-foreground">
        {children}
      </div>
    </article>
  );
}

export function DocsTable({
  head,
  rows,
}: {
  head: React.ReactNode[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border/80">
      <Table className="text-[13px]">
        <TableHeader className="bg-card/60">
          <TableRow className="border-border/80 hover:bg-transparent">
            {head.map((cell, index) => (
              <TableHead
                className="h-10 px-4 font-medium text-[12px] text-muted-foreground"
                key={index}
              >
                {cell}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, rowIndex) => (
            <TableRow
              className="border-border/70 hover:bg-muted/20"
              key={rowIndex}
            >
              {row.map((cell, cellIndex) => (
                <TableCell
                  className="whitespace-normal px-4 py-2.5 align-top text-[13px] leading-5 text-foreground/85"
                  key={cellIndex}
                >
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function DocsList({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground/70">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

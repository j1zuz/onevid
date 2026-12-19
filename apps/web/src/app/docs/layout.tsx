import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@workspace/ui/components/sidebar";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import { TransitionLink } from "glimm/next";
import { SplinePointer } from "lucide-react";
import type { ReactNode } from "react";
import { ChristmasControls } from "@/components/christmas-mode";
import { DocsAgentPrompt } from "@/components/docs/docs-agent-prompt";
import { DocsSidebar } from "@/components/docs/docs-sidebar";
import Footer from "@/components/footer";
import { HEADER_BOTTOM_CORNERS_CLASS } from "@/lib/header-frame-classes";

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider className="mx-auto flex min-h-dvh w-full max-w-5xl flex-1 flex-col bg-background text-foreground [&_[data-slot=sidebar-gap]]:hidden">
      <header
        className={cn(
          "sticky top-0 z-40 flex items-center justify-between bg-background/95 px-4 py-3 backdrop-blur supports-backdrop-filter:bg-background/80 md:px-6",
          HEADER_BOTTOM_CORNERS_CLASS
        )}
      >
        <TransitionLink className="flex items-center gap-2" href="/">
          {/* biome-ignore lint/performance/noImgElement: logo SVG estático local */}
          <img
            alt="Onevid"
            className="size-8 object-cover"
            height={32}
            src="/logo.svg"
            width={32}
          />
          <span className="font-semibold text-sm">Onevid</span>
        </TransitionLink>
        <div className="flex items-center gap-2">
          <ChristmasControls />
          <TransitionLink
            className={cn(buttonVariants(), "btn-primary")}
            data-dpad-focusable
            data-dpad-primary
            href="/home"
          >
            <SplinePointer data-icon="inline-start" />
            Streaming
          </TransitionLink>
        </div>
      </header>

      <div className="flex w-full min-w-0 flex-1">
        <DocsSidebar />

        <SidebarInset className="min-w-0 bg-background">
          <div className="mx-auto flex w-full max-w-[46rem] items-center justify-between gap-3 px-6 pt-4 md:px-14 md:pt-6">
            <SidebarTrigger className="-ml-2 md:hidden" />
            <div className="ml-auto">
              <DocsAgentPrompt />
            </div>
          </div>
          <div className="mx-auto w-full max-w-[46rem] px-6 pt-3 pb-10 md:px-14 md:pt-3 md:pb-14">
            {children}
          </div>
          <div className="mt-auto px-4 md:px-6">
            <Footer />
          </div>
        </SidebarInset>
      </div>
    </SidebarProvider>
  );
}

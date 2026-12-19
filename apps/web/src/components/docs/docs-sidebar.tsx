"use client";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@workspace/ui/components/sidebar";
import { cn } from "@workspace/ui/lib/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DOCS_NAV } from "@/components/docs/docs-nav";

function getActiveSection(pathname: string): string {
  if (pathname === "/docs") {
    return "introduction";
  }
  if (pathname.startsWith("/docs/")) {
    return pathname.slice("/docs/".length).split("/")[0] ?? "";
  }
  return "";
}

function getDocsHref(id: string): string {
  return id === "introduction" ? "/docs" : `/docs/${id}`;
}

export function DocsSidebar() {
  const { setOpenMobile } = useSidebar();
  const pathname = usePathname();
  const activeId = getActiveSection(pathname);

  return (
    <Sidebar
      className="sticky top-[60px] bottom-auto h-[calc(100svh-60px)] shrink-0 border-r-0! md:left-auto! md:ml-8 [&_[data-slot=sidebar-inner]]:bg-background"
      collapsible="offcanvas"
    >
      <SidebarContent className="overscroll-contain px-4 pt-3 pb-5 md:px-5 md:pt-5 md:pb-8 md:pr-5 md:pl-12 [scrollbar-color:rgba(255,255,255,0.2)_transparent] [scrollbar-width:thin]! [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar]:block! [&::-webkit-scrollbar]:w-1.5">
        {DOCS_NAV.map((group) => (
          <SidebarGroup
            className="p-0 pb-3 last:pb-0 md:pb-5"
            key={group.label}
          >
            <SidebarGroupLabel className="h-auto px-2.5 pb-1 font-semibold text-[13px] text-foreground/90 md:pb-1.5">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0 md:gap-0.5">
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      className={cn(
                        "h-auto min-h-6 rounded-lg px-2.5 py-0.5 font-normal text-[13px] leading-5 md:min-h-7 md:py-1",
                        "text-muted-foreground hover:bg-transparent hover:text-foreground",
                        "data-active:bg-transparent data-active:font-normal data-active:text-foreground",
                        "[&>span:last-child]:overflow-visible [&>span:last-child]:whitespace-normal [&>span:last-child]:text-clip"
                      )}
                      isActive={activeId === item.id}
                      onClick={() => setOpenMobile(false)}
                      render={<Link href={getDocsHref(item.id)} />}
                    >
                      {item.label}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </Sidebar>
  );
}

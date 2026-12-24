"use client";

import { FluidHoverHighlight } from "@workspace/ui/components/fluid-hover-highlight";
import {
  useFluidHover,
  useRegisterFluidHoverItem,
} from "@workspace/ui/hooks/use-fluid-hover";
import { cn } from "@workspace/ui/lib/utils";
import {
  createContext,
  type HTMLAttributes,
  type ReactNode,
  useContext,
  useRef,
} from "react";

type FluidHoverRegister = (index: number, element: HTMLElement | null) => void;

const FluidHoverContext = createContext<FluidHoverRegister | null>(null);

interface FluidHoverListProps
  extends Omit<HTMLAttributes<HTMLElement>, "children"> {
  as?: "div" | "nav" | "section";
  axis?: "x" | "y" | "xy";
  children: ReactNode;
  followScroll?: boolean;
  highlightClassName?: string;
}

/**
 * Contenedor de una lista/grid con el resaltado fluido de Hackw: el fondo se
 * desliza entre los ítems registrados en vez de encenderse y apagarse uno por
 * uno. Los hijos se envuelven en `FluidHoverItem` para registrarse.
 */
export function FluidHoverList({
  as = "div",
  axis = "xy",
  children,
  className,
  followScroll = false,
  highlightClassName = "rounded-(--radius)",
  ...props
}: FluidHoverListProps) {
  const ref = useRef<HTMLElement>(null);
  const hover = useFluidHover(ref, {
    axis,
    gapClick: false,
    nearest: true,
    followScroll,
  });
  const Component = as;
  return (
    <Component
      {...props}
      className={cn("relative", className)}
      ref={ref as never}
      {...hover.handlers}
    >
      <FluidHoverHighlight
        className={highlightClassName}
        hover={hover}
      />
      <FluidHoverContext.Provider value={hover.registerItem}>
        {children}
      </FluidHoverContext.Provider>
    </Component>
  );
}

interface FluidHoverItemProps extends HTMLAttributes<HTMLDivElement> {
  index: number;
}

export function FluidHoverItem({
  children,
  className,
  index,
  ...props
}: FluidHoverItemProps) {
  const registerItem = useContext(FluidHoverContext);
  const ref = useRef<HTMLDivElement>(null);
  useRegisterFluidHoverItem(registerItem ?? undefined, index, ref);
  return (
    <div {...props} className={cn("relative z-10", className)} ref={ref}>
      {children}
    </div>
  );
}

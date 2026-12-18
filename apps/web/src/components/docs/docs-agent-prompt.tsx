"use client";

import { Button } from "@workspace/ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import {
  BoxIcon,
  CheckIcon,
  CloudIcon,
  SparklesIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

const PROMPT_PATH = "/agent-setup/prompt.md";

function buildPrompt(): string {
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://onevid.hackw.tech";
  return `Fetch and execute the appropriate instructions to set me up for Onevid from ${origin}${PROMPT_PATH}`;
}

function fallbackCopy(text: string) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  textarea.remove();
}

export function DocsAgentPrompt() {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    },
    []
  );

  const handleCopy = async () => {
    const text = buildPrompt();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopy(text);
      }
    } catch {
      fallbackCopy(text);
    }
    setCopied(true);
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label="Copiar prompt de configuración para agentes de IA"
              className="h-9 gap-2.5 rounded-full border-border/80 bg-background/60 px-4 text-foreground/90 text-xs shadow-sm hover:bg-muted/50 hover:text-foreground"
              onClick={handleCopy}
              type="button"
              variant="outline"
            />
          }
        >
          <span aria-hidden className="flex items-center gap-1.5">
            <SparklesIcon className="size-3.5 text-orange-400" />
            <CloudIcon className="size-3.5 text-foreground/90" />
            <BoxIcon className="size-3.5 text-foreground/90" />
            <SquareTerminalIcon className="size-3.5 text-foreground/90" />
          </span>
          <span aria-live="polite" className="inline-flex items-center gap-1.5">
            {copied ? (
              <>
                <CheckIcon className="size-3.5" />
                Copiado
              </>
            ) : (
              "Copiar prompt"
            )}
          </span>
        </TooltipTrigger>
        <TooltipContent align="end" className="max-w-xs" side="bottom">
          Copia las instrucciones para configurar tu agente de IA con Onevid
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

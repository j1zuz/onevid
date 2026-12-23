import { schedulePosthogInit } from "./src/lib/posthog-client";

// Carga PostHog en idle, después del primer pintado. La configuración y el
// filtro de excepciones viven en posthog-client.ts.
schedulePosthogInit();

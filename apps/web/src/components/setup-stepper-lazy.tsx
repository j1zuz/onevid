"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";

type SetupStepperProps = ComponentProps<
  (typeof import("@/components/stepper-onevid"))["SetupStepper"]
>;

// El stepper (con `motion/react` y todos los formularios de configuración) no
// se pinta en el /home normal una vez completado el setup; mantenerlo en el
// import estático metía su chunk (~180 KB) en la carga inicial de todo /home.
const SetupStepper = dynamic(
  () =>
    import("@/components/stepper-onevid").then((mod) => mod.SetupStepper),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        className="h-72 w-full animate-pulse rounded-xl bg-muted/40"
      />
    ),
  }
);

export function SetupStepperLazy(props: SetupStepperProps) {
  return <SetupStepper {...props} />;
}

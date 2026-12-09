import { renderPinResetEmail } from "@/email/email";
import { getEmailBinding, getEmailFrom } from "@/lib/cloudflare-email";
import { createPinResetCode } from "@/lib/onevid-profile";

export interface PinResetSendResult {
  /** Código en claro SOLO en desarrollo, para poder probar sin proveedor de correo. */
  devCode?: string;
  sent: boolean;
}

/**
 * Genera un código de reseteo de PIN nuevo y lo manda al correo de la cuenta.
 *
 * `createPinResetCode` reemplaza cualquier código anterior del usuario, así que
 * pedir otro invalida el que se hubiera enviado antes (misma clave por cuenta:
 * el código acredita el correo, no un perfil concreto).
 *
 * Sin proveedor de correo (desarrollo local) no se envía nada: el código se
 * escribe en la consola y se devuelve en `devCode` para que la UI pueda
 * mostrarlo. En producción, si el envío falla, `sent` es false.
 */
export async function sendPinResetCode(
  userId: string,
  email: string
): Promise<PinResetSendResult> {
  const code = await createPinResetCode(userId);
  const { html, subject } = await renderPinResetEmail(code, email);
  const from = getEmailFrom();

  try {
    const emailBinding = getEmailBinding();
    if (emailBinding) {
      await emailBinding.send({ from, to: email, subject, html });
      return { sent: true };
    }
    if (process.env.NODE_ENV === "development") {
      // Local: sin proveedor de correo, el código va a la consola y a la UI.
      console.info(`[onevid] código de reseteo de PIN (dev): ${code}`);
      return { sent: true, devCode: code };
    }
    return { sent: false };
  } catch {
    return { sent: false };
  }
}

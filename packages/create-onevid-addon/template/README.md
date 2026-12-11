# onevid-addon

Un addon del protocolo Onevid para Cloudflare Workers, hecho con
[`@j1zuz/onevid-sdk`](https://www.npmjs.com/package/@j1zuz/onevid-sdk).

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Ejecuta el addon en `http://localhost:8787` |
| `npm run check` | Comprueba el addon local contra el protocolo (con `npm run dev` activo) |
| `npm run deploy` | Despliega el addon en Cloudflare Workers |
| `npm run typecheck` | Comprueba los tipos |

Requiere Node 22.18+ y [Cloudflare CLI](https://developers.cloudflare.com/cf/)
(`npm run deploy` usa `cf deploy`; Wrangler queda solo como bundler de build).

## Pasos

1. Cambia los datos de `TITLES` en `src/index.ts` por tu fuente de datos.
2. Cambia `id`, `name` y `description` en `createAddon`. El `id` es estable:
   no lo cambies después de publicar el addon.
3. Despliega con `npm run deploy`. El comando imprime la URL pública.
4. Comprueba el addon desplegado:

   ```sh
   npx onevid-check https://<tu-addon>.workers.dev
   ```

5. En OneVid, abre la configuración de complementos, pega la URL pública en
   "URL del servidor" y pulsa "Añadir". La URL no lleva `/v1/manifest`.

## Documentación

- [Inicio rápido](https://github.com/j1zuz/onevid/blob/main/docs/sdk/inicio-rapido.md)
- [Referencia](https://github.com/j1zuz/onevid/blob/main/docs/sdk/referencia.md)
- [De Stremio a Onevid](https://github.com/j1zuz/onevid/blob/main/docs/sdk/de-stremio-a-onevid.md)

# create-onevid-addon

Crea un addon del protocolo [Onevid](https://github.com/j1zuz/onevid/blob/main/docs/onevid-protocol.md)
para Cloudflare Workers, hecho con `@j1zuz/onevid-sdk`.

```sh
npm create onevid-addon mi-addon
cd mi-addon
npm install
npm run dev
```

El nombre de la carpeta es el nombre del addon y del Worker: letras
minúsculas, dígitos y guiones. La carpeta no puede tener archivos.

El addon nuevo tiene un catálogo y streams de dos películas abiertas. Cambia
esos datos por tu fuente de datos y sigue el
[inicio rápido](https://github.com/j1zuz/onevid/blob/main/docs/sdk/inicio-rapido.md).

## Licencia

Apache-2.0

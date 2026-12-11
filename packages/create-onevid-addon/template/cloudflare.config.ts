import { defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "onevid-addon",
		compatibilityDate: "2026-12-01",
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
	},
});

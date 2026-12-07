import { formatReport, runConformance } from "@j1zuz/onevid-sdk/testing";
import worker from "./quick";

const report = await runConformance(
  (url, init) => worker.fetch(new Request(url, init)),
  "https://addon.test",
  { item: { type: "movie", ids: { imdb: "tt1727587" } } }
);
console.log(formatReport(report));
if (!report.ok) {
  throw new Error(formatReport(report));
}

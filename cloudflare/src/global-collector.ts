import { closeExpiredOpportunities } from "./expiry.ts";
import { syncTedOpportunities } from "./ted-ingestion.ts";
import { syncHaicopOpportunities } from "./haicop-ingestion.ts";
import { syncWorldBankOpportunities } from "./worldbank-ingestion.ts";
import { syncFindTenderOpportunities, syncContractsFinderOpportunities } from "./uk-ingestion.ts";
import { syncBoampOpportunities } from "./boamp-ingestion.ts";
import { syncCanadaBuysOpportunities } from "./canadabuys-ingestion.ts";
import { syncCanadaBuysAwards } from "./canadabuys-awards-ingestion.ts";
import { syncPncpOpportunities } from "./pncp-ingestion.ts";
import { syncTunepsOpportunities } from "./tuneps-ingestion.ts";

export const GLOBAL_PROCUREMENT_SOURCES = [
  {
    id: "TED",
    name: "Tenders Electronic Daily",
    country_coverage: "European Union and participating TED publication jurisdictions",
    official_url: "https://ted.europa.eu/",
  },
  {
    id: "PNCP",
    name: "Brazil National Public Procurement Portal",
    country_coverage: "Brazil — federal, state, district and municipal public procurement",
    official_url: "https://pncp.gov.br/",
  },
  {
    id: "WORLDBANK",
    name: "World Bank Procurement",
    country_coverage: "World Bank-financed projects across participating countries",
    official_url: "https://projects.worldbank.org/en/projects-operations/procurement",
  },
  {
    id: "HAICOP",
    name: "Tunisian Public Procurement Portal",
    country_coverage: "Tunisia",
    official_url: "https://www.marchespublics.gov.tn/",
  },
  {
    id: "TUNEPS",
    name: "Tunisia Online E-Procurement System",
    country_coverage: "Tunisia — public e-bidding notices",
    official_url: "https://www.tuneps.tn/portail/offres",
  },
  {
    id: "BOAMP",
    name: "Bulletin officiel des annonces des marchés publics",
    country_coverage: "France",
    official_url: "https://www.boamp.fr/",
  },
  {
    id: "CanadaBuys",
    name: "CanadaBuys Federal Tender Notices",
    country_coverage: "Canada — federal procurement entities",
    official_url: "https://canadabuys.canada.ca/en/tender-opportunities",
  },
  {
    id: "CanadaBuys Awards",
    name: "CanadaBuys Federal Award Notices",
    country_coverage: "Canada — federal award notices and contract results",
    official_url: "https://open.canada.ca/data/en/dataset/a1acb126-9ce8-40a9-b889-5da2b1dd20cb",
  },
  {
    id: "UK Find a Tender",
    name: "UK Find a Tender",
    country_coverage: "United Kingdom",
    official_url: "https://www.find-tender.service.gov.uk/",
  },
  {
    id: "UK Contracts Finder",
    name: "UK Contracts Finder",
    country_coverage: "United Kingdom",
    official_url: "https://www.contractsfinder.service.gov.uk/",
  },
] as const;

export type GlobalCollectorSource = typeof GLOBAL_PROCUREMENT_SOURCES[number]["id"];

export interface CollectorAdapterResult {
  status: "success" | "partial" | "locked";
  pages_processed: number;
  notices_processed: number;
  cycle_completed?: boolean;
  latest_window_complete?: boolean;
  date_completed?: boolean;
}

export interface GlobalCollectorRun {
  source: GlobalCollectorSource;
  status: "success" | "partial" | "locked" | "error";
  pages_processed: number;
  notices_processed: number;
  expired_opportunities_closed: number;
  error?: string;
}

export interface GlobalCollectorDependencies {
  ted: () => Promise<CollectorAdapterResult>;
  haicop: () => Promise<CollectorAdapterResult>;
  worldbank: () => Promise<CollectorAdapterResult>;
  pncp: () => Promise<CollectorAdapterResult>;
  tuneps: () => Promise<CollectorAdapterResult>;
  findTender: () => Promise<CollectorAdapterResult>;
  contractsFinder: () => Promise<CollectorAdapterResult>;
  boamp: () => Promise<CollectorAdapterResult>;
  canadaBuys: () => Promise<CollectorAdapterResult>;
  canadaBuysAwards: () => Promise<CollectorAdapterResult>;
  closeExpired: (source: GlobalCollectorSource, now: Date) => Promise<number>;
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 700);
}

/**
 * Runs each official source connector independently. A temporary outage at one
 * source must not prevent the other countries/portals from refreshing.
 */
export async function runGlobalCollectorCycle(
  dependencies: GlobalCollectorDependencies,
  now = new Date(),
  selectedSources?: readonly GlobalCollectorSource[],
): Promise<{
  event: "global_procurement_collector_cycle";
  sources: GlobalCollectorRun[];
  successful_sources: number;
  failed_sources: number;
  notices_processed: number;
}> {
  const connectors: Array<{
    source: GlobalCollectorSource;
    run: () => Promise<CollectorAdapterResult>;
    isComplete: (result: CollectorAdapterResult) => boolean;
  }> = [
    { source: "TED", run: dependencies.ted, isComplete: (result) => result.cycle_completed === true },
    { source: "HAICOP", run: dependencies.haicop, isComplete: (result) => result.latest_window_complete === true },
    { source: "WORLDBANK", run: dependencies.worldbank, isComplete: (result) => result.date_completed === true },
    { source: "PNCP", run: dependencies.pncp, isComplete: (result) => result.latest_window_complete === true },
    { source: "TUNEPS", run: dependencies.tuneps, isComplete: (result) => result.latest_window_complete === true },
    { source: "BOAMP", run: dependencies.boamp, isComplete: (result) => result.cycle_completed === true },
    { source: "CanadaBuys", run: dependencies.canadaBuys, isComplete: (result) => result.cycle_completed === true },
    { source: "CanadaBuys Awards", run: dependencies.canadaBuysAwards, isComplete: (result) => result.cycle_completed === true },
    { source: "UK Find a Tender", run: dependencies.findTender, isComplete: (result) => result.cycle_completed === true },
    { source: "UK Contracts Finder", run: dependencies.contractsFinder, isComplete: (result) => result.cycle_completed === true },
  ];

  const selectedConnectors = selectedSources
    ? connectors.filter((connector) => selectedSources.includes(connector.source))
    : connectors;

  // Keep each scheduled cohort small enough to stay within the Worker CPU
  // budget. A bounded pool still protects each cohort from request bursts.
  const sources = new Array<GlobalCollectorRun>(selectedConnectors.length);
  let nextConnectorIndex = 0;
  const runNextConnector = async (): Promise<void> => {
    while (true) {
      const connectorIndex = nextConnectorIndex++;
      if (connectorIndex >= selectedConnectors.length) return;
      const connector = selectedConnectors[connectorIndex];
      try {
        const result = await connector.run();
        let expired = 0;
        if (connector.isComplete(result)) {
          try {
            expired = await dependencies.closeExpired(connector.source, now);
          } catch (error) {
            sources[connectorIndex] = {
              source: connector.source,
              status: "error",
              pages_processed: result.pages_processed,
              notices_processed: result.notices_processed,
              expired_opportunities_closed: 0,
              error: "Expiry reconciliation failed: " + errorMessage(error),
            };
            continue;
          }
        }
        sources[connectorIndex] = {
          source: connector.source,
          status: result.status,
          pages_processed: result.pages_processed,
          notices_processed: result.notices_processed,
          expired_opportunities_closed: expired,
        };
      } catch (error) {
        sources[connectorIndex] = {
          source: connector.source,
          status: "error",
          pages_processed: 0,
          notices_processed: 0,
          expired_opportunities_closed: 0,
          error: errorMessage(error),
        };
      }
    }
  };

  const concurrency = Math.min(2, selectedConnectors.length);
  await Promise.all(Array.from({ length: concurrency }, () => runNextConnector()));

  return {
    event: "global_procurement_collector_cycle",
    sources,
    successful_sources: sources.filter((source) => source.status !== "error").length,
    failed_sources: sources.filter((source) => source.status === "error").length,
    notices_processed: sources.reduce((total, source) => total + source.notices_processed, 0),
  };
}

async function runTrackedSource(
  db: D1Database,
  source: GlobalCollectorSource,
  now: Date,
  run: () => Promise<CollectorAdapterResult>,
): Promise<CollectorAdapterResult> {
  const startedAt = now.toISOString();
  try {
    const result = await run();
    // A locked connector did not acquire ownership of the sync row. Do not
    // overwrite the active run's cursor, lease timestamp, or progress.
    if (result.status === "locked") return result;
    await db.prepare(`
      INSERT INTO global_source_sync_state
        (source, last_started_at, last_finished_at, last_status, last_error, last_imported, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(source) DO UPDATE SET
        last_started_at = excluded.last_started_at,
        last_finished_at = excluded.last_finished_at,
        last_status = excluded.last_status,
        last_error = NULL,
        last_imported = excluded.last_imported,
        updated_at = CURRENT_TIMESTAMP
    `).bind(source, startedAt, new Date().toISOString(), result.status, result.notices_processed).run();
    return result;
  } catch (error) {
    await db.prepare(`
      INSERT INTO global_source_sync_state
        (source, last_started_at, last_finished_at, last_status, last_error, last_imported, updated_at)
      VALUES (?, ?, ?, 'error', ?, 0, CURRENT_TIMESTAMP)
      ON CONFLICT(source) DO UPDATE SET
        last_started_at = excluded.last_started_at,
        last_finished_at = excluded.last_finished_at,
        last_status = 'error',
        last_error = excluded.last_error,
        last_imported = 0,
        updated_at = CURRENT_TIMESTAMP
    `).bind(source, startedAt, new Date().toISOString(), errorMessage(error)).run();
    throw error;
  }
}

export async function runGlobalProcurementCollectors(
  db: D1Database,
  now = new Date(),
  selectedSources?: readonly GlobalCollectorSource[],
): Promise<{
  event: "global_procurement_collector_cycle";
  sources: GlobalCollectorRun[];
  successful_sources: number;
  failed_sources: number;
  notices_processed: number;
}> {
  return runGlobalCollectorCycle({
    ted: () => runTrackedSource(db, "TED", now, () => syncTedOpportunities(db, now)),
    haicop: () => runTrackedSource(db, "HAICOP", now, () => syncHaicopOpportunities(db, now)),
    worldbank: () => runTrackedSource(db, "WORLDBANK", now, () => syncWorldBankOpportunities(db, now)),
    pncp: () => runTrackedSource(db, "PNCP", now, () => syncPncpOpportunities(db, now)),
    tuneps: () => runTrackedSource(db, "TUNEPS", now, () => syncTunepsOpportunities(db, now)),
    findTender: () => runTrackedSource(db, "UK Find a Tender", now, () => syncFindTenderOpportunities(db, now)),
    contractsFinder: () => runTrackedSource(db, "UK Contracts Finder", now, () => syncContractsFinderOpportunities(db, now)),
    boamp: () => runTrackedSource(db, "BOAMP", now, () => syncBoampOpportunities(db, now)),
    canadaBuys: () => runTrackedSource(db, "CanadaBuys", now, () => syncCanadaBuysOpportunities(db, now)),
    canadaBuysAwards: () => runTrackedSource(db, "CanadaBuys Awards", now, () => syncCanadaBuysAwards(db, now)),
    closeExpired: (source, at) => closeExpiredOpportunities(db, at, source),
  }, now, selectedSources);
}

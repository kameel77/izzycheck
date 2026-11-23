/**
 * Ręczny test identyfikacji VIN na realnym Audatex (bez zapisu do bazy).
 * Użycie:
 *   npx tsx scripts/identify-vin.ts <VIN> new <YYYY> [YYYY-MM-DD]
 *   npx tsx scripts/identify-vin.ts <VIN> used <YYYY-MM-DD>
 * Wypisuje JSON w kontrakcie ExternalVinIdentification (czyta AUDATEX_* z `.env`).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AudatexValuationAdapter } from "../lib/audatex/valuation.ts";
import { toExternalVinIdentification } from "../lib/integrations/mamygo/mapper.ts";
import { validateVinRequest } from "../lib/integrations/mamygo/request.ts";
import { resolveIdentifyDates } from "../lib/integrations/mamygo/service.ts";

const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../.env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx > 0) {
      const key = trimmed.substring(0, eqIdx).trim();
      const val = trimmed.substring(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

async function main() {
  const [, , vin, vehicleCondition, thirdArg, fourthArg] = process.argv;
  const normalizedCondition = typeof vehicleCondition === "string" ? vehicleCondition.trim().toLowerCase() : undefined;
  const body =
    normalizedCondition === "new"
      ? { vin, vehicleCondition, productionYear: thirdArg, firstRegistrationDate: fourthArg }
      : normalizedCondition === "used"
        ? { vin, vehicleCondition, firstRegistrationDate: thirdArg }
        : { vin, vehicleCondition };

  const validation = validateVinRequest(body);
  if (!validation.ok) {
    console.error(
      `Użycie:\n  npx tsx scripts/identify-vin.ts <VIN> new <YYYY> [YYYY-MM-DD]\n  npx tsx scripts/identify-vin.ts <VIN> used <YYYY-MM-DD>\n${validation.message}`,
    );
    process.exit(1);
  }

  const { dateOfFirstReg, manufactureDate } = resolveIdentifyDates(validation);
  const raw = await new AudatexValuationAdapter().identifyVehicle({
    vin: validation.vin,
    dateOfFirstReg,
    manufactureDate,
  });
  console.log(JSON.stringify(toExternalVinIdentification(validation.vin, raw), null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exit(1);
});

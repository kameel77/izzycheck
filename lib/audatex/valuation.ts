import { XMLParser } from "fast-xml-parser";
import { createHash } from "crypto";
import { escapeXml } from "./xml.ts";
import { VinValuationInput, IdentifyVehicleInput, ValuationResult, EquipmentItem, NonRetryableError, VinNotFoundError, VehicleIdentificationRaw } from "./types.ts";
import {
  AUDAVIN_GET_CAR_BY_VIN_RESPONSE,
  AUDAVALUATION_EVALUATE_CAR_RESPONSE,
  VEHICLE_DATA_CLASSIFICATION_RESPONSE,
} from "./fixtures.ts";

function cleanEnv(val: string | undefined, defaultVal = ""): string {
  if (!val) return defaultVal;
  return val.trim().replace(/^["']|["']$/g, "");
}

const VIN_IN_FAULT_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/gi;
const XML_NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeNumericAndNamedEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (match, code) => {
      const cp = Number(code);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex) => {
      const cp = parseInt(hex, 16);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    })
    .replace(/&(amp|lt|gt|quot|apos);/gi, (match, name) => {
      return XML_NAMED_ENTITIES[name.toLowerCase()] ?? match;
    });
}

function redactVins(text: string): string {
  return text.replace(VIN_IN_FAULT_RE, "[REDACTED_VIN]");
}

/** Wyciąga i sanityzuje treść SOAP <faultstring> (dekoduje encje, maskuje VIN, skraca do 200 znaków). */
export function extractSafeSoapFault(errText: string): string | undefined {
  const match = errText.match(/<(?:[a-z0-9_-]+:)?faultstring(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?faultstring>/i);
  if (!match) return undefined;

  const cleaned = redactVins(decodeNumericAndNamedEntities(match[1])).replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}…` : cleaned;
}

function normalizeFaultText(text: string): string {
  const decoded = text
    .replace(/&#(\d+);/g, (match, code) => {
      const cp = Number(code);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex) => {
      const cp = parseInt(hex, 16);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    });
  return decoded
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[łŁ]/g, "l")
    .toLowerCase();
}

function isVinNotFoundFault(errText: string): boolean {
  const normalized = normalizeFaultText(errText);
  return (
    normalized.includes("brak dopasowania") ||
    normalized.includes("wyszukiwania wedlug numeru vin") ||
    normalized.includes("dopasowany w bazie danych ibs")
  );
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  trimValues: true,
});

export class AudatexValuationAdapter {
  private isMockMode: boolean;
  private timeoutMs: number;
  private maxRetries: number;

  constructor() {
    this.isMockMode = cleanEnv(process.env.AUDATEX_MOCK_MODE) === "true";
    this.timeoutMs = parseInt(cleanEnv(process.env.AUDATEX_TIMEOUT_MS, "15000"), 10);
    this.maxRetries = parseInt(cleanEnv(process.env.AUDATEX_MAX_RETRIES, "2"), 10);
  }

  public getIsMockMode(): boolean {
    return this.isMockMode;
  }

  /**
   * Evaluates vehicle: GetCarByVinWs -> EvaluateCarFull (with graceful fallback) -> GetClassificationByIBSCode
   */
  async evaluateVehicle(input: VinValuationInput): Promise<ValuationResult> {
    if (this.isMockMode) {
      return this.parseMockValuation(input);
    }

    const marketCode = cleanEnv(input.marketCode || process.env.AUDATEX_MARKET_CODE, "PL");
    const language = cleanEnv(input.language || process.env.AUDATEX_LANGUAGE, "PL");

    const carVinResult = await this.getCarByVinWs(input, marketCode, language);

    let evaluationResult = { newPriceCv: 0, marketPriceCob: 0, technicalValueTh: 0 };
    let valuationUnavailable = false;
    let valuationError: string | undefined;
    let valuationNonRetryable = false;
    try {
      evaluationResult = await this.evaluateCarFull(
        input,
        carVinResult.ibsCode,
        carVinResult.equipments,
        carVinResult.packets,
        language
      );
    } catch (err: unknown) {
      if (err instanceof NonRetryableError && err.soapFault) {
        valuationError = err.soapFault;
      } else if (err instanceof Error && err.message) {
        const sanitized = redactVins(err.message).replace(/\s+/g, " ").trim();
        valuationError = sanitized.length > 200 ? `${sanitized.slice(0, 200)}…` : sanitized;
      }
      console.warn(
        `[AUDATEX_VALUATION_FALLBACK] EvaluateCarFull failed; returning vehicle classification and equipment without market valuation.${valuationError ? ` | Reason: ${valuationError}` : ""}`
      );
      valuationUnavailable = true;
      valuationNonRetryable = err instanceof NonRetryableError;
    }

    if (!valuationUnavailable && !(Number.isFinite(evaluationResult.marketPriceCob) && evaluationResult.marketPriceCob > 0)) {
      valuationUnavailable = true;
      valuationError = "Brak ceny w odpowiedzi EvaluateCarFull";
    }

    const classificationResult = await this.getClassificationByIBSCode(input, carVinResult.ibsCode, marketCode, language);

    return {
      ibsCode: carVinResult.ibsCode,
      make: classificationResult.make || "Nieznana",
      model: classificationResult.model || "Nieznany",
      variant: classificationResult.variant || "",
      newPriceCv: evaluationResult.newPriceCv || 0,
      marketPriceCob: evaluationResult.marketPriceCob || 0,
      technicalValueTh: evaluationResult.technicalValueTh || 0,
      mileageUsed: input.mileage && input.mileage > 0 ? input.mileage : 0,
      isAverageMileageUsed: !input.mileage || input.mileage === 0,
      manufactureDate: input.manufactureDate || undefined,
      standardEquipment: classificationResult.standardEquipment,
      optionalEquipment: classificationResult.optionalEquipment,
      technicalSpec: classificationResult.technicalSpec,
      valuationUnavailable,
      ...(valuationError ? { valuationError } : {}),
      ...(valuationNonRetryable ? { valuationNonRetryable } : {}),
    };
  }

  /**
   * Identyfikacja pojazdu po VIN i dacie pierwszej rejestracji (bez wyceny): GetCarByVinWs -> GetClassificationByIBSCode.
   * Zwraca surowe XML-e, żeby dało się je cache'ować; mapowanie na kontrakt robi lib/integrations/mamygo.
   */
  async identifyVehicle(input: IdentifyVehicleInput): Promise<VehicleIdentificationRaw> {
    if (this.isMockMode) {
      const car = this.readCarByVinResult(AUDAVIN_GET_CAR_BY_VIN_RESPONSE);
      return {
        ibsCode: car!.ibsCode,
        fittedEquipmentCodes: car!.equipments,
        vinXml: AUDAVIN_GET_CAR_BY_VIN_RESPONSE,
        classificationXml: VEHICLE_DATA_CLASSIFICATION_RESPONSE,
      };
    }

    const marketCode = cleanEnv(process.env.AUDATEX_MARKET_CODE, "PL");
    const language = cleanEnv(process.env.AUDATEX_LANGUAGE, "PL");

    let vinXml: string;
    try {
      vinXml = await this.fetchCarByVinXml(input.vin, input.dateOfFirstReg, marketCode, language);
    } catch (err) {
      if (err instanceof NonRetryableError && err.isVinNotFoundFault) throw new VinNotFoundError();
      throw err;
    }

    const car = this.readCarByVinResult(vinXml);
    if (!car) throw new VinNotFoundError();

    const classificationXml = await this.fetchClassificationXml(
      car.ibsCode,
      input.manufactureDate || input.dateOfFirstReg,
      marketCode,
      language,
    );

    return {
      ibsCode: car.ibsCode,
      fittedEquipmentCodes: car.equipments,
      vinXml,
      classificationXml,
    };
  }

  /** Wspólne wywołanie GetCarByVinWs: zwraca surowy XML odpowiedzi. */
  private async fetchCarByVinXml(vin: string, dateOfFirstReg: string, marketCode: string, language: string): Promise<string> {
    const endpoint = cleanEnv(process.env.AUDATEX_VALUATION_ENDPOINT, "https://te5adxwseu.taxexpert.cz/TE5_AUDAVIN_Service.asmx");
    const certHash = cleanEnv(process.env.AUDATEX_CERTIFICATE_HASH);
    const licenceNumber = cleanEnv(process.env.AUDATEX_LICENCE_NUMBER);

    const body = `
      <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:te5="http://TE5.ibs-expert.cz/">
        <soapenv:Header/>
        <soapenv:Body>
          <te5:GetCarByVinWs>
            <te5:vin>${escapeXml(String(vin).trim())}</te5:vin>
            <te5:language>${escapeXml(language)}</te5:language>
            <te5:marketCode>${escapeXml(marketCode)}</te5:marketCode>
            <te5:dateOfFirstReg>${escapeXml(String(dateOfFirstReg).trim())}</te5:dateOfFirstReg>
            <te5:certificateHash>${escapeXml(certHash)}</te5:certificateHash>
            <te5:licenceNumber>${escapeXml(licenceNumber)}</te5:licenceNumber>
          </te5:GetCarByVinWs>
        </soapenv:Body>
      </soapenv:Envelope>
    `;

    return this.postSoapWithRetry(endpoint, body, "http://TE5.ibs-expert.cz/GetCarByVinWs");
  }

  /** Czyta wynik GetCarByVinWs; null, gdy odpowiedź nie zawiera IbsCode. */
  private readCarByVinResult(responseText: string) {
    const parsed = xmlParser.parse(responseText);
    const resultNode = parsed["soap:Envelope"]?.["soap:Body"]?.["GetCarByVinWsResponse"]?.["GetCarByVinWsResult"];

    if (!resultNode || !resultNode["IbsCode"]) {
      return null;
    }

    const eqCodes = this.extractStringArray(resultNode["AdditionalEquipmentsCodes"]);
    const packetCodes = this.extractStringArray(resultNode["AdditionalPacketCodes"]);

    return {
      ibsCode: String(resultNode["IbsCode"]),
      equipments: eqCodes,
      packets: packetCodes,
    };
  }

  private async getCarByVinWs(input: VinValuationInput, marketCode: string, language: string) {
    const responseText = await this.fetchCarByVinXml(input.vin, input.dateOfFirstReg, marketCode, language);
    const result = this.readCarByVinResult(responseText);

    if (!result) {
      throw new NonRetryableError("AUDATEX_VALUATION_ERROR: Identyfikacja AUDAVIN nie zwróciła IBSCode dla podanego VIN.");
    }

    return result;
  }

  private async evaluateCarFull(input: VinValuationInput, ibsCode: string, equipments: string[], packets: string[], language: string) {
    const endpoint = cleanEnv(process.env.AUDATEX_VALUATION_SERVICE_ENDPOINT, "https://te5wseu.taxexpert.cz/TE5_EvaluationServices.asmx");
    const certHash = cleanEnv(process.env.AUDATEX_CERTIFICATE_HASH);
    const licenceNumber = cleanEnv(process.env.AUDATEX_LICENCE_NUMBER);
    const valuationDate = input.valuationDate ? String(input.valuationDate).trim() : new Date().toISOString().split("T")[0];

    const eqXml = equipments.map(c => `
      <InputEvaluationEquipment>
        <EquipmentType>OptionalSpecified</EquipmentType>
        <Code>${escapeXml(c)}</Code>
      </InputEvaluationEquipment>
    `).join("");

    const pktXml = packets.map(p => `
      <InputEvaluationEquipmentPacket>
        <EquipmentPacketType>Optional</EquipmentPacketType>
        <Code>${escapeXml(p)}</Code>
      </InputEvaluationEquipmentPacket>
    `).join("");

    const body = `
      <SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/">
        <SOAP-ENV:Header/>
        <SOAP-ENV:Body>
          <EvaluateCarFull xmlns="http://TE5.ibs-expert.cz/">
            <language>${escapeXml(language)}</language>
            <car>
              <IBSCode>${escapeXml(String(ibsCode).trim())}</IBSCode>
              <DV>${escapeXml(String(input.dateOfFirstReg).trim())}</DV>
              <DO>${escapeXml(valuationDate)}</DO>
              <KPS>${escapeXml(input.mileage || 0)}</KPS>
              <Equipments>${eqXml}</Equipments>
              <EquipmentPackets>${pktXml}</EquipmentPackets>
            </car>
            <certificateHash>${escapeXml(certHash)}</certificateHash>
            <licenceNumber>${escapeXml(licenceNumber)}</licenceNumber>
          </EvaluateCarFull>
        </SOAP-ENV:Body>
      </SOAP-ENV:Envelope>
    `;

    const responseText = await this.postSoapWithRetry(endpoint, body, "http://TE5.ibs-expert.cz/EvaluateCarFull");
    const parsed = xmlParser.parse(responseText);
    const evalResult = parsed["soap:Envelope"]?.["soap:Body"]?.["EvaluateCarFullResponse"]?.["EvaluateCarFullResult"];

    return {
      newPriceCv: parseFloat(evalResult?.["CVv"] || 0),
      marketPriceCob: parseFloat(evalResult?.["COBv"] || 0),
      technicalValueTh: parseFloat(evalResult?.["THv"] || 0),
    };
  }

  /** Wspólne wywołanie GetClassificationByIBSCode: zwraca surowy XML odpowiedzi. */
  private async fetchClassificationXml(ibsCode: string, dateSource: string | undefined, marketCode: string, language: string): Promise<string> {
    const endpoint = cleanEnv(process.env.AUDATEX_VEHICLE_DATA_ENDPOINT, "https://te5wseu.taxexpert.cz/TE5_VehicleData.asmx");
    const certHash = cleanEnv(process.env.AUDATEX_CERTIFICATE_HASH);
    const licenceNumber = cleanEnv(process.env.AUDATEX_LICENCE_NUMBER);

    let monthXml = "";
    let yearXml = "";
    if (dateSource && /^\d{4}-\d{2}/.test(String(dateSource).trim())) {
      const [y, m] = String(dateSource).trim().split("-");
      monthXml = `<ManufacturedMonth>${escapeXml(m)}</ManufacturedMonth>`;
      yearXml = `<ManufacturedYear>${escapeXml(y)}</ManufacturedYear>`;
    }

    const body = `
      <SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/">
        <SOAP-ENV:Header/>
        <SOAP-ENV:Body>
          <GetClassificationByIBSCode xmlns="http://TE5.ibs-expert.cz/">
            <marketCode>${escapeXml(marketCode)}</marketCode>
            <language>${escapeXml(language)}</language>
            ${monthXml}
            ${yearXml}
            <IBSCode>${escapeXml(String(ibsCode).trim())}</IBSCode>
            <certificateHash>${escapeXml(certHash)}</certificateHash>
            <licenceNumber>${escapeXml(licenceNumber)}</licenceNumber>
          </GetClassificationByIBSCode>
        </SOAP-ENV:Body>
      </SOAP-ENV:Envelope>
    `;

    return this.postSoapWithRetry(endpoint, body, "http://TE5.ibs-expert.cz/GetClassificationByIBSCode");
  }

  private async getClassificationByIBSCode(input: VinValuationInput, ibsCode: string, marketCode: string, language: string) {
    const responseText = await this.fetchClassificationXml(ibsCode, input.manufactureDate || input.dateOfFirstReg, marketCode, language);
    return this.parseClassificationXml(responseText);
  }

  private parseClassificationXml(xmlText: string) {
    const parsed = xmlParser.parse(xmlText);
    const resultNode = parsed["soap:Envelope"]?.["soap:Body"]?.["GetClassificationByIBSCodeResponse"]?.["GetClassificationByIBSCodeResult"]?.["ResultedTypes"];

    let make = "";
    let model = "";
    let variant = "";

    const rawAttributes: Record<string, string> = {};
    let engineCapacityCm3: number | undefined;
    let enginePowerKw: number | undefined;
    let enginePowerHp: number | undefined;
    let isEnginePowerHpCalculated: boolean | undefined;
    let fuelType: string | undefined;
    let driveType: string | undefined;
    let gearboxType: string | undefined;
    let gearCount: number | undefined;
    let bodyType: string | undefined;
    let doorsCount: number | undefined;
    let seatsCount: number | undefined;
    let curbWeightKg: number | undefined;
    let grossWeightKg: number | undefined;
    let lengthMm: number | undefined;
    let widthMm: number | undefined;
    let heightMm: number | undefined;
    let wheelbaseMm: number | undefined;
    let wheelSize: string | undefined;
    let emissionStandard: string | undefined;
    let maxSpeedKmh: number | undefined;

    const params = resultNode?.["CarInfo"]?.["Parameteres"]?.["Parameter"];
    if (Array.isArray(params)) {
      for (const p of params) {
        const desc = String(p["Description"] || "").trim();
        const val = String(p["Value"] || "").trim();
        if (!desc) continue;

        let consumed = true;

        if (desc === "manufacturerName") {
          make = val;
        } else if (desc === "modelName") {
          model = val;
        } else if (desc === "typeName") {
          variant = val;
        } else if (desc === "engineCapacity") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) engineCapacityCm3 = num;
        } else if (desc === "engineKW" || desc === "enginePowerKw") {
          const num = parseFloat(val);
          if (!isNaN(num)) enginePowerKw = Math.round(num);
        } else if (desc === "engineHP" || desc === "enginePowerHp") {
          const num = parseFloat(val);
          if (!isNaN(num)) {
            enginePowerHp = Math.round(num);
            isEnginePowerHpCalculated = false;
          }
        } else if (desc === "engineFuelType" || desc === "fuelType") {
          if (val === "BA") fuelType = "Benzyna";
          else if (val === "NM") fuelType = "Diesel";
          else if (val === "EL") fuelType = "Elektryczny";
          else if (val === "HY") fuelType = "Hybrydowy";
          else if (val === "LPG") fuelType = "LPG / Benzyna";
          else if (val === "CNG") fuelType = "CNG";
          else fuelType = val;
        } else if (desc === "axlePowered" || desc === "driveType") {
          if (val === "4x4") driveType = "4x4";
          else if (val === "P1") driveType = "Napęd przedni (FWD)";
          else if (val === "Z1") driveType = "Napęd tylny (RWD)";
          else driveType = val;
        } else if (desc === "gearBox" || desc === "gearBoxType" || desc === "gearboxType") {
          if (val === "A") gearboxType = "Automatyczna";
          else if (val === "M") gearboxType = "Manualna";
          else if (val !== "n/a" && val) gearboxType = val;
        } else if (desc === "gearNumber" || desc === "gearCount") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) gearCount = num;
        } else if (desc === "carBodyType" || desc === "carBodyKind" || desc === "bodyType") {
          if (val === "kupe") bodyType = "Coupé";
          else if (val === "kombi") bodyType = "Kombi";
          else if (val === "sedan") bodyType = "Sedan";
          else if (val === "hatchback") bodyType = "Hatchback";
          else if (val === "suv") bodyType = "SUV";
          else bodyType = val;
        } else if (desc === "carDoorNr" || desc === "doorsCount") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) doorsCount = num;
        } else if (desc === "sittingPlaceNr" || desc === "seatsCount") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) seatsCount = num;
        } else if (desc === "weightServiceAble" || desc === "curbWeightKg") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) curbWeightKg = num;
        } else if (desc === "weightTotal" || desc === "grossWeightKg") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) grossWeightKg = num;
        } else if (desc === "length" || desc === "lengthMm") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) lengthMm = num;
        } else if (desc === "width" || desc === "widthMm") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) widthMm = num;
        } else if (desc === "height" || desc === "heightMm") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) heightMm = num;
        } else if (desc === "wheelBase" || desc === "wheelbaseMm") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) wheelbaseMm = num;
        } else if (desc === "tireFront" || desc === "wheelSize") {
          wheelSize = val;
        } else if (desc === "katalyzatorUS_EuroNorm" || desc === "emissionStandard") {
          emissionStandard = val;
        } else if (desc === "speedMax" || desc === "maxSpeedKmh") {
          const num = parseInt(val, 10);
          if (!isNaN(num)) maxSpeedKmh = num;
        } else {
          consumed = false;
          rawAttributes[desc] = val;
        }
      }
    }

    // If vendor did not provide HP directly, derive it from kW and mark as calculated
    if (enginePowerHp === undefined && enginePowerKw !== undefined) {
      enginePowerHp = Math.round(enginePowerKw * 1.35962);
      isEnginePowerHpCalculated = true;
    }

    const technicalSpec = {
      engineCapacityCm3,
      enginePowerKw,
      enginePowerHp,
      isEnginePowerHpCalculated,
      fuelType,
      driveType,
      gearboxType,
      gearCount,
      bodyType,
      doorsCount,
      seatsCount,
      curbWeightKg,
      grossWeightKg,
      lengthMm,
      widthMm,
      heightMm,
      wheelbaseMm,
      wheelSize,
      emissionStandard,
      maxSpeedKmh,
      rawAttributes: Object.keys(rawAttributes).length > 0 ? rawAttributes : undefined,
    };

    const rawEquipments = resultNode?.["CarInfo"]?.["Equipments"]?.["Equipment"] || resultNode?.["Equipment"] || resultNode?.["CarInfo"]?.["Equipment"];
    const equipmentsRaw = Array.isArray(rawEquipments) ? rawEquipments : rawEquipments ? [rawEquipments] : [];
    const standardEquipment: EquipmentItem[] = [];
    const optionalEquipment: EquipmentItem[] = [];

    for (const eq of equipmentsRaw) {
      const item: EquipmentItem = {
        code: String(eq["Code"] || ""),
        name: String(eq["Name"] || ""),
        type: eq["EquipmentType"] === "Standard" ? "Standard" : "Optional",
      };

      if (item.type === "Standard") standardEquipment.push(item);
      else optionalEquipment.push(item);
    }

    return { make, model, variant, standardEquipment, optionalEquipment, technicalSpec };
  }

  public async postSoapWithRetry(url: string, body: string, soapAction: string): Promise<string> {
    let lastError: any = null;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "text/xml; charset=utf-8",
            SOAPAction: soapAction,
          },
          body,
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (!res.ok) {
          const errText = await res.text();
          // SECURITY COMPLIANCE: Log ONLY operational metadata + payload hash + sanitized faultstring (no raw XML/VIN).
          const responseHash = createHash("sha256").update(errText).digest("hex").substring(0, 12);
          const safeFault = extractSafeSoapFault(errText);
          console.error(
            `[AUDATEX_VALUATION_ERROR] Service: AudaValuation | Action: ${soapAction} | HTTP Status: ${res.status} | ResponseHash: ${responseHash} | Attempt: ${attempt}${safeFault ? ` | Fault: ${safeFault}` : ""}`
          );

          const isUnclassifiable =
            errText.includes("Pojazd nie może być sklasyfikowany") ||
            errText.toLowerCase().includes("cannot be classified");

          const vinNotFound = isVinNotFoundFault(errText);
          // Transient gateway error without a permanent fault: retryable, handled by the backoff in catch.
          if (res.status >= 502 && res.status <= 504 && !isUnclassifiable && !vinNotFound) {
            throw new Error(`AUDATEX_VALUATION_ERROR: Serwis wycen Audatex jest chwilowo niedostępny (HTTP ${res.status}).`);
          }

          const sanitizedMessage = isUnclassifiable
            ? "AUDATEX_VALUATION_ERROR: Pojazd nie może zostać sklasyfikowany w katalogu wycen dla podanego numeru VIN i daty pierwszej rejestracji."
            : `AUDATEX_VALUATION_ERROR: Błąd komunikacji z serwisem wycen Audatex (HTTP ${res.status}).`;
          const nonRetryable = new NonRetryableError(sanitizedMessage);
          nonRetryable.isVinNotFoundFault = vinNotFound;
          if (safeFault) nonRetryable.soapFault = safeFault;
          throw nonRetryable;
        } else {
          return await res.text();
        }
      } catch (err: any) {
        clearTimeout(timer);
        if (err instanceof NonRetryableError || err.isNonRetryable) {
          throw err;
        }

        lastError = err;
        if (err.name === "AbortError") {
          lastError = new Error(`AUDATEX_TIMEOUT_ERROR: Przekroczono limit czasu oczekiwania SOAP (${this.timeoutMs}ms).`);
        }
        if (attempt === this.maxRetries) break;
        await new Promise((r) => setTimeout(r, attempt * 1000));
      }
    }

    throw lastError || new Error(`AUDATEX_VALUATION_ERROR: Usługa AudaValuation SOAP nie odpowiedziała.`);
  }

  private extractStringArray(node: any): string[] {
    if (!node) return [];
    const item = node["string"];
    if (Array.isArray(item)) return item.map(String);
    if (item) return [String(item)];
    return [];
  }

  private parseMockValuation(input: VinValuationInput): ValuationResult {
    const classification = this.parseClassificationXml(VEHICLE_DATA_CLASSIFICATION_RESPONSE);
    return {
      ibsCode: "965392",
      make: classification.make || "BMW",
      model: classification.model || "Seria 4 Coupé F32",
      variant: classification.variant || "428i xDrive (A8)",
      newPriceCv: 208909.0,
      marketPriceCob: 124500.0,
      technicalValueTh: 121000.0,
      mileageUsed: input.mileage && input.mileage > 0 ? input.mileage : 0,
      isAverageMileageUsed: !input.mileage || input.mileage === 0,
      manufactureDate: input.manufactureDate || undefined,
      standardEquipment: classification.standardEquipment,
      optionalEquipment: classification.optionalEquipment,
      technicalSpec: classification.technicalSpec,
    };
  }
}

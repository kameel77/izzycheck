export class NonRetryableError extends Error {
  public isNonRetryable = true;
  /** Ustawiane przez postSoapWithRetry, gdy fault Audatex oznacza brak dopasowania VIN (GetCarByVinWs). */
  public isVinNotFoundFault = false;
  /** Zsanitowana treść SOAP <faultstring> (bez VIN i bez raw XML) do diagnostyki. */
  public soapFault?: string;
  constructor(message: string) {
    super(message);
    this.name = "NonRetryableError";
  }
}

/** Audatex nie rozpoznał VIN (fault "brak dopasowania" albo odpowiedź bez IbsCode). Komunikat nie zawiera VIN. */
export class VinNotFoundError extends NonRetryableError {
  constructor() {
    super("AUDATEX_VIN_NOT_FOUND: Audatex nie rozpoznał podanego numeru VIN.");
    this.name = "VinNotFoundError";
  }
}

/** Surowy wynik identyfikacji po VIN (bez wyceny): XML-e nadają się do cache'owania i późniejszego mapowania. */
export interface VehicleIdentificationRaw {
  ibsCode: string;
  fittedEquipmentCodes: string[];
  vinXml: string;
  classificationXml: string;
}

export interface IdentifyVehicleInput {
  vin: string;
  dateOfFirstReg: string; // YYYY-MM-DD
  manufactureDate?: string; // YYYY-MM lub YYYY-MM-DD
}

export interface VinValuationInput {
  vin: string;
  dateOfFirstReg: string; // YYYY-MM-DD
  mileage?: number;
  valuationDate?: string; // YYYY-MM-DD
  manufactureDate?: string; // YYYY-MM-DD (Dedykowane potwierdzone źródło daty produkcji)
  marketCode?: string;
  language?: string;
}

export interface EquipmentItem {
  code: string;
  name: string;
  type: "Standard" | "Optional";
  price?: number;
}

export interface VehicleTechnicalSpec {
  engineCapacityCm3?: number;
  enginePowerKw?: number;
  enginePowerHp?: number;
  isEnginePowerHpCalculated?: boolean;
  fuelType?: string;
  driveType?: string;
  gearboxType?: string;
  gearCount?: number;
  bodyType?: string;
  doorsCount?: number;
  seatsCount?: number;
  curbWeightKg?: number;
  grossWeightKg?: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  wheelbaseMm?: number;
  wheelSize?: string;
  emissionStandard?: string;
  maxSpeedKmh?: number;
  rawAttributes?: Record<string, string>;
}

export interface ValuationResult {
  ibsCode: string;
  make: string;
  model: string;
  variant: string;
  newPriceCv: number;
  marketPriceCob: number;
  technicalValueTh: number;
  mileageUsed: number;
  isAverageMileageUsed: boolean;
  manufactureDate?: string;
  standardEquipment: EquipmentItem[];
  optionalEquipment: EquipmentItem[];
  technicalSpec?: VehicleTechnicalSpec;
  valuationUnavailable?: boolean;
  valuationError?: string;
  valuationNonRetryable?: boolean;
  rawXml?: string;
}

export interface ClaimCheckInput {
  vin: string;
  country?: string;
  currency?: string;
  firstRegistration?: string;
}

export interface ClaimCheckResult {
  hasHistory: boolean;
  isShortVin: boolean;
  isFullVin: boolean;
  isMileageAvailable: boolean;
  photosStatus: "POSSIBLY_AVAILABLE" | "NO_PHOTOS" | "NOT_ALLOWED" | "ERROR";
  photosIdentifier?: string;
  advice?: string;
  rawXml?: string;
}

import { DamageAssessment } from "../damage/normalize-damage-assessment.ts";

export interface DamageClaimDetail {
  claimId: string;
  accidentDate?: string;
  creationDate?: string;
  country?: string;
  makeModel?: string;
  mileage?: number;
  damageValue?: number;
  currency?: string;
  isTotalLoss: boolean;
  mandateCode?: string;
  mandateDescription?: string;
  affectedZones: string[]; // List of 28 body zones & glass zones
  significantParts: string[]; // List of part group names (e.g. Passive safety, Braking system)
  damageAssessment?: DamageAssessment;
  /** true: matched only by the last 5 VIN characters (possibly another vehicle); undefined: unknown. */
  isShortVinMatch?: boolean;
}

export interface ClaimDetailsResult {
  claims: DamageClaimDetail[];
  rawXml?: string;
}

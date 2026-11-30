import assert from "node:assert";
import { test, describe } from "node:test";
import { AudatexHistoryAdapter } from "../history.ts";
import { AudatexValuationAdapter, extractSafeSoapFault } from "../valuation.ts";
import { NonRetryableError } from "../types.ts";

process.env.AUDATEX_MOCK_MODE = "true";

describe("Audatex Integration Adapters", () => {
  const historyAdapter = new AudatexHistoryAdapter();
  const valuationAdapter = new AudatexValuationAdapter();

  test("Translates mandate codes correctly", () => {
    assert.strictEqual(historyAdapter.translateMandateCode("D1"), "Kolizja drogowa");
    assert.strictEqual(historyAdapter.translateMandateCode("RW"), "Aukcja AON – Szkoda całkowita");
    assert.strictEqual(historyAdapter.translateMandateCode("5J"), "Szkoda szyby – uderzenie kamieniem");
  });

  test("Translates significant parts groups correctly", () => {
    const res = historyAdapter.translateSignificantParts("001,008");
    assert.deepStrictEqual(res, [
      "Systemy bezpieczeństwa biernego (Airbag / Pasy)",
      "Układ hamulcowy",
    ]);
  });

  test("Parses positive mock valuation correctly", async () => {
    const val = await valuationAdapter.evaluateVehicle({
      vin: "WBA3N51030KS15173",
      dateOfFirstReg: "2021-04-15",
      mileage: 45200,
    });

    assert.strictEqual(val.ibsCode, "965392");
    assert.strictEqual(val.make, "BMW");
    assert.strictEqual(val.model, "Seria 4 Coupé F32");
    assert.strictEqual(val.newPriceCv, 208909.0);
    assert.strictEqual(val.marketPriceCob, 124500.0);
    assert.ok(val.technicalSpec);
    assert.strictEqual(val.technicalSpec.engineCapacityCm3, 1997);
    assert.strictEqual(val.technicalSpec.enginePowerKw, 180);
    assert.strictEqual(val.technicalSpec.enginePowerHp, 245);
    assert.strictEqual(val.technicalSpec.isEnginePowerHpCalculated, false);
    assert.strictEqual(val.technicalSpec.fuelType, "Benzyna");
    assert.strictEqual(val.technicalSpec.driveType, "4x4");
    assert.strictEqual(val.technicalSpec.gearboxType, "Automatyczna");
    assert.strictEqual(val.technicalSpec.bodyType, "Coupé");
    assert.ok(val.technicalSpec.rawAttributes);
    assert.strictEqual(val.technicalSpec.rawAttributes["marketCode"], "PL");
    assert.strictEqual(val.technicalSpec.rawAttributes["enginePowerKw"], undefined);
  });

  test("Parses claim history positive check", async () => {
    const res = await historyAdapter.checkClaimHistory({
      vin: "WBA3N51030KS15173",
    });

    assert.strictEqual(res.hasHistory, true);
    assert.strictEqual(res.isFullVin, true);
  });

  test("Parses claim details with multiple damage claims", async () => {
    const res = await historyAdapter.getClaimDetails({
      vin: "WBA3N51030KS15173",
    });

    assert.strictEqual(res.claims.length, 2);
    assert.strictEqual(res.claims[0].damageValue, 18450.0);
    assert.strictEqual(res.claims[1].country, "D");
    assert.strictEqual(res.claims[1].mandateCode, "RW");
    assert.strictEqual(res.claims[1].mandateDescription, "Aukcja AON – Szkoda całkowita");
    assert.strictEqual(res.claims[1].isTotalLoss, true);
  });

  test("Parses AON claim with empty value/currency, insurance country D, and top-level technical-control RW", () => {
    const aonXml = `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/">
      <SOAP-ENV:Body>
        <ns2:getDetailsResponse xmlns:ns2="urn:HistoryWSDL">
          <ns2:getDetailsReturn><![CDATA[<claim-history>
            <result>
              <claim id="2026-08-11.AON.1202608117370361">
                <claim>
                  <accident-date/>
                </claim>
                <assessment>
                  <mandate><code/></mandate>
                  <currency/>
                  <damage-value/>
                </assessment>
                <vehicle>
                  <car-manufacturer>MERCEDES-BENZ</car-manufacturer>
                  <car-model>GLC</car-model>
                  <mileage>6463</mileage>
                </vehicle>
                <country>AON</country>
                <creation>2026-08-11</creation>
                <insurance>
                  <country>D</country>
                </insurance>
                <technical-control>
                  <code>RW</code>
                </technical-control>
              </claim>
            </result>
          </claim-history>]]></ns2:getDetailsReturn>
        </ns2:getDetailsResponse>
      </SOAP-ENV:Body>
    </SOAP-ENV:Envelope>`;

    const res = (historyAdapter as any).parseGetDetailsXml(aonXml);
    assert.strictEqual(res.claims.length, 1);
    assert.strictEqual(res.claims[0].country, "D");
    assert.strictEqual(res.claims[0].isTotalLoss, true);
    assert.strictEqual(res.claims[0].mandateCode, "RW");
    assert.strictEqual(res.claims[0].mandateDescription, "Aukcja AON – Szkoda całkowita");
    assert.strictEqual(res.claims[0].damageValue, 0);
    assert.strictEqual(res.claims[0].mileage, 6463);
  });

  test("Falls back to classification and equipment when EvaluateCarFull fails", async () => {
    const adapter = new AudatexValuationAdapter();
    (adapter as any).isMockMode = false;
    (adapter as any).getCarByVinWs = async () => ({
      ibsCode: "965392",
      equipments: ["STD1"],
      packets: [],
    });
    (adapter as any).getClassificationByIBSCode = async () => ({
      make: "Mercedes-Benz",
      model: "GLC Coupe",
      variant: "AMG 63",
      standardEquipment: [{ code: "S1", name: "ABS", type: "Standard" }],
      optionalEquipment: [{ code: "O1", name: "Pakiet AMG", type: "Optional" }],
      technicalSpec: { engineCapacityCm3: 1991, enginePowerKw: 350 },
    });
    (adapter as any).evaluateCarFull = async () => {
      const err = new NonRetryableError("AUDATEX_VALUATION_ERROR: HTTP 500");
      err.soapFault = "Pojazd nie może być sklasyfikowany dla [REDACTED_VIN]";
      throw err;
    };

    const res = await adapter.evaluateVehicle({
      vin: "W1NKJ8AB8TF449019",
      dateOfFirstReg: "2025-07-24",
      mileage: 6400,
    });

    assert.strictEqual(res.ibsCode, "965392");
    assert.strictEqual(res.make, "Mercedes-Benz");
    assert.strictEqual(res.model, "GLC Coupe");
    assert.strictEqual(res.standardEquipment.length, 1);
    assert.strictEqual(res.optionalEquipment.length, 1);
    assert.strictEqual(res.technicalSpec?.engineCapacityCm3, 1991);
    assert.strictEqual(res.marketPriceCob, 0);
    assert.strictEqual(res.newPriceCv, 0);
    assert.strictEqual(res.technicalValueTh, 0);
    assert.strictEqual(res.valuationUnavailable, true);
    assert.strictEqual(res.valuationError, "Pojazd nie może być sklasyfikowany dla [REDACTED_VIN]");
  });

  test("extractSafeSoapFault decodes entities, redacts VIN, and ignores non-SOAP HTML", () => {
    const soap = `<soap:Envelope><soap:Body><soap:Fault><faultstring>Pojazd W1NKJ8AB8TF449019 nie mo&#380;e by&#263; wyceniony &amp; sklasyfikowany</faultstring></soap:Fault></soap:Body></soap:Envelope>`;
    const extracted = extractSafeSoapFault(soap);
    assert.strictEqual(extracted, "Pojazd [REDACTED_VIN] nie może być wyceniony & sklasyfikowany");
    assert.ok(!extracted?.includes("W1NKJ8AB8TF449019"));
    assert.strictEqual(extractSafeSoapFault("<html><body>502 Bad Gateway</body></html>"), undefined);
  });
});

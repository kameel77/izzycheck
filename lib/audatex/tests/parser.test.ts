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
    assert.strictEqual(res.valuationNonRetryable, true);
  });

  test("extractSafeSoapFault decodes entities, redacts VIN, and ignores non-SOAP HTML", () => {
    const soap = `<soap:Envelope><soap:Body><soap:Fault><faultstring>Pojazd W1NKJ8AB8TF449019 nie mo&#380;e by&#263; wyceniony &amp; sklasyfikowany</faultstring></soap:Fault></soap:Body></soap:Envelope>`;
    const extracted = extractSafeSoapFault(soap);
    assert.strictEqual(extracted, "Pojazd [REDACTED_VIN] nie może być wyceniony & sklasyfikowany");
    assert.ok(!extracted?.includes("W1NKJ8AB8TF449019"));
    assert.strictEqual(extractSafeSoapFault("<html><body>502 Bad Gateway</body></html>"), undefined);
  });

  const cheEnvelope = (method: "hasHistory" | "getDetails", inner: string) =>
    `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body><ns2:${method}Response xmlns:ns2="urn:HistoryWSDL"><ns2:${method}Return><![CDATA[${inner}]]></ns2:${method}Return></ns2:${method}Response></SOAP-ENV:Body></SOAP-ENV:Envelope>`;

  const assertRetryableIncomplete = (fn: () => unknown, label: string) => {
    assert.throws(fn, (err: any) => {
      assert.ok(!(err instanceof NonRetryableError), `${label}: must stay retryable`);
      assert.ok(err.message.startsWith("AUDATEX_CHE_ERROR: Audatex zwrócił niepełną odpowiedź"), err.message);
      return true;
    }, label);
  };

  test("hasHistory without an explicit true/false result is a retryable error, not 'no damage'", () => {
    const bodies = [
      "<claim-history><photosStatus>NO_PHOTOS</photosStatus></claim-history>",
      "<claim-history><error>Internal error</error></claim-history>",
      "<claim-history><result/></claim-history>",
      "<claim-history><result>unknown</result></claim-history>",
      "<claim-history/>",
      "<other/>",
      "",
    ];
    for (const body of bodies) {
      assertRetryableIncomplete(() => (historyAdapter as any).parseHasHistoryXml(cheEnvelope("hasHistory", body)), body);
    }
  });

  test("hasHistory accepts true/false regardless of case and whitespace", () => {
    for (const [raw, expected] of [["true", true], ["false", false], [" TRUE ", true], ["False", false]] as const) {
      const res = (historyAdapter as any).parseHasHistoryXml(
        cheEnvelope("hasHistory", `<claim-history><result>${raw}</result></claim-history>`),
      );
      assert.strictEqual(res.hasHistory, expected, raw);
    }
  });

  test("getDetails without claim-history or result is a retryable error; empty result means no claims", () => {
    const bodies = [
      "<claim-history><error>Internal error</error></claim-history>",
      "<claim-history/>",
      "<other/>",
      "",
    ];
    for (const body of bodies) {
      assertRetryableIncomplete(() => (historyAdapter as any).parseGetDetailsXml(cheEnvelope("getDetails", body)), body);
    }
    const res = (historyAdapter as any).parseGetDetailsXml(cheEnvelope("getDetails", "<claim-history><result/></claim-history>"));
    assert.deepStrictEqual(res, { claims: [] });
  });

  test("getDetails marks a claim whose own <vin> differs from the requested VIN as a short VIN match", () => {
    const vin = "WBA3N51030KS15173";
    const claimXml = (id: string, claimVin?: string) =>
      `<claim id="${id}">${claimVin === undefined ? "" : `<vin>${claimVin}</vin>`}<assessment/></claim>`;
    // the response-level <vin> must not be taken for a claim's VIN
    const xml = cheEnvelope(
      "getDetails",
      `<claim-history><vin>${vin}</vin><result>${[
        claimXml("full", vin),
        claimXml("masked", "XXXXXXXXXXXX15173"),
        claimXml("lower", `  ${vin.toLowerCase()}  `),
        claimXml("missing"),
        claimXml("empty", ""),
      ].join("")}</result></claim-history>`,
    );

    const res = (historyAdapter as any).parseGetDetailsXml(xml, ` ${vin.toLowerCase()} `);
    assert.deepStrictEqual(
      res.claims.map((c: any) => [c.claimId, c.isShortVinMatch]),
      [["full", false], ["masked", true], ["lower", false], ["missing", undefined], ["empty", undefined]],
    );
    assert.ok(!JSON.stringify(res).includes("XXXXXXXXXXXX15173"), "the returned VIN is not kept");

    const unknown = (historyAdapter as any).parseGetDetailsXml(xml);
    assert.ok(unknown.claims.every((c: any) => c.isShortVinMatch === undefined));
  });

  test("EvaluateCarFull 200 without a positive price marks the valuation unavailable (retryable)", async () => {
    const responses = [
      "",
      "<EvaluateCarFullResult><COBv>0</COBv></EvaluateCarFullResult>",
      "<EvaluateCarFullResult><CVv>abc</CVv><COBv>abc</COBv><THv>abc</THv></EvaluateCarFullResult>",
    ];
    for (const inner of responses) {
      const adapter = new AudatexValuationAdapter();
      (adapter as any).isMockMode = false;
      (adapter as any).getCarByVinWs = async () => ({ ibsCode: "IBS1", equipments: [], packets: [] });
      (adapter as any).getClassificationByIBSCode = async () => ({
        make: "BMW",
        model: "3",
        variant: "320d",
        standardEquipment: [],
        optionalEquipment: [],
      });
      (adapter as any).postSoapWithRetry = async () =>
        `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><EvaluateCarFullResponse>${inner}</EvaluateCarFullResponse></soap:Body></soap:Envelope>`;

      const res = await adapter.evaluateVehicle({ vin: "TESTVIN0000000000", dateOfFirstReg: "2020-01-01" });
      assert.strictEqual(res.valuationUnavailable, true, inner);
      assert.strictEqual(res.valuationError, "Brak ceny w odpowiedzi EvaluateCarFull", inner);
      assert.ok(!res.valuationNonRetryable, inner);
      assert.deepStrictEqual([res.newPriceCv, res.marketPriceCob, res.technicalValueTh], [0, 0, 0], inner);
    }
  });
});

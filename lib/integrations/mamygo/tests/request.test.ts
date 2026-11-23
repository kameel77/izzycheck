import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { validateVinRequest, vinForUsageLog } from "../request.ts";
import { syntheticVin } from "./fixtures.ts";

describe("validateVinRequest", () => {
  test("poprawny VIN i vehicleCondition są normalizowane (trim + wielkość liter)", () => {
    const result = validateVinRequest({
      vin: `  ${syntheticVin("k").toLowerCase()} `,
      vehicleCondition: " Used ",
      firstRegistrationDate: " 2017-11-15 ",
    });
    assert.deepEqual(result, {
      ok: true,
      vin: syntheticVin("K"),
      vehicleCondition: "used",
      productionYear: null,
      firstRegistrationDate: "2017-11-15",
    });
  });

  test("new wymaga productionYear; opcjonalnie przyjmuje firstRegistrationDate", () => {
    assert.deepEqual(
      validateVinRequest({ vin: syntheticVin(), vehicleCondition: "NEW", productionYear: " 2026 " }),
      {
        ok: true,
        vin: syntheticVin(),
        vehicleCondition: "new",
        productionYear: "2026",
        firstRegistrationDate: null,
      },
    );
    assert.deepEqual(
      validateVinRequest({
        vin: syntheticVin(),
        vehicleCondition: "new",
        productionYear: "2026",
        firstRegistrationDate: "2026-11-20",
      }),
      {
        ok: true,
        vin: syntheticVin(),
        vehicleCondition: "new",
        productionYear: "2026",
        firstRegistrationDate: "2026-11-20",
      },
    );
  });

  test("used wymaga firstRegistrationDate; opcjonalnie przyjmuje productionYear", () => {
    assert.deepEqual(
      validateVinRequest({
        vin: syntheticVin(),
        vehicleCondition: "used",
        firstRegistrationDate: "2017-11-15",
        productionYear: "2017",
      }),
      {
        ok: true,
        vin: syntheticVin(),
        vehicleCondition: "used",
        productionYear: "2017",
        firstRegistrationDate: "2017-11-15",
      },
    );
  });

  test("brak lub niepoprawny vehicleCondition oraz brak wymaganych dat/lat to błąd", () => {
    assert.equal(validateVinRequest({ vin: syntheticVin() }).ok, false);
    assert.equal(validateVinRequest({ vin: syntheticVin(), vehicleCondition: "demo", productionYear: "2026" }).ok, false);
    assert.equal(validateVinRequest({ vin: syntheticVin(), vehicleCondition: 1, productionYear: "2026" }).ok, false);
    assert.equal(validateVinRequest({ vin: syntheticVin(), vehicleCondition: "new" }).ok, false);
    assert.equal(validateVinRequest({ vin: syntheticVin(), vehicleCondition: "new", firstRegistrationDate: "2026-11-23" }).ok, false);
    assert.equal(validateVinRequest({ vin: syntheticVin(), vehicleCondition: "used" }).ok, false);
    assert.equal(validateVinRequest({ vin: syntheticVin(), vehicleCondition: "used", productionYear: "2020" }).ok, false);
  });

  test("zły format productionYear lub niepoprawna firstRegistrationDate to błąd", () => {
    for (const productionYear of ["", "26", "abcd", "1899", "2101", 2026]) {
      assert.equal(
        validateVinRequest({ vin: syntheticVin(), vehicleCondition: "new", productionYear }).ok,
        false,
        `productionYear ${String(productionYear)} powinien być odrzucony`,
      );
    }
    for (const firstRegistrationDate of ["", "2024/01/01", "2024-02-30", "2024-13-01", "2023-02-29", "1899-12-31", 20240101]) {
      assert.equal(
        validateVinRequest({ vin: syntheticVin(), vehicleCondition: "used", firstRegistrationDate }).ok,
        false,
        `firstRegistrationDate ${String(firstRegistrationDate)} powinna być odrzucona`,
      );
    }
    assert.equal(
      validateVinRequest({ vin: syntheticVin(), vehicleCondition: "used", firstRegistrationDate: "2017-11-15", productionYear: "" }).ok,
      false,
      "pusty string w opcjonalnym productionYear powinien być odrzucony",
    );
    assert.equal(
      validateVinRequest({ vin: syntheticVin(), vehicleCondition: "new", productionYear: "2026", firstRegistrationDate: "" }).ok,
      false,
      "pusty string w opcjonalnym firstRegistrationDate powinien być odrzucony",
    );
  });

  test("productionYear nie może być późniejszy niż rok pierwszej rejestracji", () => {
    assert.equal(
      validateVinRequest({
        vin: syntheticVin(),
        vehicleCondition: "used",
        firstRegistrationDate: "2017-11-15",
        productionYear: "2018",
      }).ok,
      false,
    );
    assert.equal(
      validateVinRequest({
        vin: syntheticVin(),
        vehicleCondition: "new",
        productionYear: "2026",
        firstRegistrationDate: "2025-12-31",
      }).ok,
      false,
    );
    assert.equal(
      validateVinRequest({
        vin: syntheticVin(),
        vehicleCondition: "used",
        firstRegistrationDate: "2018-01-10",
        productionYear: "2017",
      }).ok,
      true,
    );
  });

  test("country i language są opcjonalne; PL/pl (bez względu na wielkość liter) przechodzi", () => {
    assert.equal(
      validateVinRequest({
        vin: syntheticVin(),
        vehicleCondition: "used",
        firstRegistrationDate: "2017-11-15",
        country: "pl",
        language: "PL",
      }).ok,
      true,
    );
    assert.equal(
      validateVinRequest({
        vin: syntheticVin(),
        vehicleCondition: "new",
        productionYear: "2026",
        country: null,
        language: null,
      }).ok,
      true,
    );
  });

  test("inny country lub language to błąd", () => {
    assert.equal(
      validateVinRequest({ vin: syntheticVin(), vehicleCondition: "new", productionYear: "2026", country: "DE" }).ok,
      false,
    );
    assert.equal(
      validateVinRequest({ vin: syntheticVin(), vehicleCondition: "new", productionYear: "2026", language: "en" }).ok,
      false,
    );
    assert.equal(
      validateVinRequest({ vin: syntheticVin(), vehicleCondition: "new", productionYear: "2026", country: 1 }).ok,
      false,
    );
  });

  test("zły VIN: długość, niedozwolone znaki I/O/Q, typ", () => {
    for (const vin of ["", "ZZZZZZZZZK000000", "ZZZZZZZZZK00000000", "ZZZZZZZZZK00000I0", "ZZZZZZZZZK00000O0", "ZZZZZZZZZK00000Q0", "ZZZZZZZZZK0000-00", 123, null]) {
      assert.equal(
        validateVinRequest({ vin, vehicleCondition: "new", productionYear: "2026" }).ok,
        false,
        `VIN ${String(vin)} powinien być odrzucony`,
      );
    }
    assert.equal(validateVinRequest({}).ok, false);
  });

  test("body, które nie jest obiektem JSON, jest odrzucane", () => {
    for (const body of [null, undefined, "x", 5, [], [{ vin: syntheticVin() }]]) {
      assert.equal(validateVinRequest(body).ok, false);
    }
  });
});

describe("vinForUsageLog", () => {
  test("obcina do 32 znaków i zwraca null dla braku tekstu", () => {
    assert.equal(vinForUsageLog({ vin: "a".repeat(50) }), "A".repeat(32));
    assert.equal(vinForUsageLog({ vin: "   " }), null);
    assert.equal(vinForUsageLog({ vin: 5 }), null);
    assert.equal(vinForUsageLog(null), null);
  });
});

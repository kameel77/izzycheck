import assert from "node:assert";
import { test } from "node:test";
import React from "react";
import { buildReportPdfViewModel } from "../report-pdf-view-model.ts";
import {
  SHORT_VIN_ALL_TITLE,
  SHORT_VIN_BADGE,
  SHORT_VIN_BODY,
  SHORT_VIN_TITLE,
  shortVinVehicleText,
} from "../../report-claims-summary.ts";

const claim = (claimId: string, accidentDate: string, zone: string, claimDate?: string) => ({
  claimId,
  accidentDate,
  claimDate: claimDate ?? accidentDate,
  damageValue: 10000,
  currency: "PLN",
  isTotalLoss: false,
  damageAssessmentJson: JSON.stringify({ damagePositionCodes: [zone] }),
});

// "old" and "new" are two assessments of one accident: only the older one is a short match.
const claims = [
  claim("full", "2022-03-01", "05"),
  claim("short", "2023-04-02", "20"),
  claim("old", "2024-05-03", "11", "2024-05-04"),
  claim("new", "2024-05-03", "11", "2024-06-10"),
];

function report(check: object | null, shortVinClaimIds?: string[], damageClaims = claims) {
  return {
    id: "report-short-vin",
    vin: "WBA3N51030KS15173",
    firstRegistrationDate: "2021-04-15",
    valuationDate: "2026-08-06",
    status: "COMPLETED",
    createdAt: "2026-08-06T12:00:00.000Z",
    moduleResults: [
      { moduleId: "CLAIM_CHECK", status: "SUCCEEDED", responseMetadata: check && JSON.stringify(check) },
      {
        moduleId: "CLAIM_DETAILS",
        status: damageClaims.length ? "SUCCEEDED" : "NOT_REQUESTED",
        responseMetadata: shortVinClaimIds ? JSON.stringify({ shortVinClaimIds }) : null,
      },
    ],
    damageClaims,
  };
}

function collectTexts(node: any): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(collectTexts);
  return node?.props?.children ? collectTexts(node.props.children) : [];
}

async function documentTexts(model: ReturnType<typeof buildReportPdfViewModel>) {
  await import("@react-pdf/renderer"); // must be loaded before the .tsx document
  const { ReportPdfDocument } = await import("../report-pdf-document.tsx");
  return collectTexts(ReportPdfDocument({ model }) as any);
}

const count = (texts: string[], wanted: string) => texts.filter((t) => t === wanted).length;

test("mixed: only the matched records are marked, including an earlier assessment", async () => {
  const model = buildReportPdfViewModel(report({ isShortVin: true, isFullVin: true }, ["short", "old"]));

  assert.deepStrictEqual(model.shortVinNotice, { title: SHORT_VIN_TITLE, body: SHORT_VIN_BODY });
  assert.deepStrictEqual(
    model.claims.map((c) => [c.claimId, c.isShortVinMatch]),
    [["full", false], ["short", true], ["new", false]],
  );
  assert.deepStrictEqual(model.claims[2].earlierAssessments.map((e) => [e.claimId, e.isShortVinMatch]), [["old", true]]);
  // counts and dedup are untouched
  assert.strictEqual(model.claims.length, 3);

  const texts = await documentTexts(model);
  assert.strictEqual(count(texts, SHORT_VIN_BODY), 1, "page 1 notice");
  assert.strictEqual(count(texts, SHORT_VIN_BADGE), 1, "one summary table badge");
});

test("all short: notice uses the 'all entries' title", () => {
  const byIds = buildReportPdfViewModel(report(null, ["full", "short", "old", "new"]));
  assert.strictEqual(byIds.shortVinNotice?.title, SHORT_VIN_ALL_TITLE);

  const byCheck = buildReportPdfViewModel(report({ isShortVin: true, isFullVin: false }, undefined, []));
  assert.strictEqual(byCheck.claimsHistoryPresentation, "HISTORY_DETECTED_DETAILS_NOT_REQUESTED");
  assert.strictEqual(byCheck.shortVinNotice?.title, SHORT_VIN_ALL_TITLE);
});

test("short matches reported but not identified: general notice, no badge", () => {
  const model = buildReportPdfViewModel(report({ isShortVin: true, isFullVin: true }, []));
  assert.deepStrictEqual(model.shortVinNotice, { title: SHORT_VIN_TITLE, body: SHORT_VIN_BODY });
  assert.ok(model.claims.every((c) => !c.isShortVinMatch));
});

test("no short matches: no notice, no badge", async () => {
  const model = buildReportPdfViewModel(report({ isShortVin: false, isFullVin: true }, []));
  assert.strictEqual(model.shortVinNotice, undefined);
  assert.ok(model.claims.every((c) => !c.isShortVinMatch && c.earlierAssessments.every((e) => !e.isShortVinMatch)));

  const texts = await documentTexts(model);
  assert.strictEqual(count(texts, SHORT_VIN_BODY) + count(texts, SHORT_VIN_BADGE), 0);
});

test("mixed claims render to a PDF", async () => {
  const { renderToBuffer } = await import("@react-pdf/renderer");
  const { ReportPdfDocument } = await import("../report-pdf-document.tsx");
  const model = buildReportPdfViewModel(report({ isShortVin: true, isFullVin: true }, ["short", "old"]));
  const buffer = await renderToBuffer(React.createElement(ReportPdfDocument, { model }) as any);
  assert.strictEqual(buffer.toString("latin1", 0, 5), "%PDF-");
});

test("a short match shows the vehicle from the Audatex record, a full match does not", async () => {
  const withVehicle = claims.map((c) => ({ ...c, makeModel: c.claimId === "old" ? undefined : `Model ${c.claimId}` }));
  const model = buildReportPdfViewModel(report({ isShortVin: true, isFullVin: true }, ["short", "old"], withVehicle));
  assert.strictEqual(model.claims[1].makeModel, "Model short");

  assert.strictEqual(shortVinVehicleText("Audi A6"), "Pojazd we wpisie Audatex: Audi A6");
  assert.strictEqual(shortVinVehicleText(null), "Pojazd we wpisie Audatex: brak danych");

  await import("@react-pdf/renderer"); // must be loaded before the .tsx document
  const { ReportPdfDocument } = await import("../report-pdf-document.tsx");
  // Expands our own components too, so the claim cards are covered.
  const expand = (node: any): string[] => {
    if (typeof node === "string") return [node];
    if (Array.isArray(node)) return node.flatMap(expand);
    if (typeof node?.type === "function") return expand(node.type(node.props));
    return node?.props?.children ? expand(node.props.children) : [];
  };
  const text = expand(ReportPdfDocument({ model }) as any).join("\n");
  assert.ok(text.includes("Pojazd we wpisie Audatex: Model short"));
  assert.ok(text.includes("Pojazd we wpisie Audatex: brak danych"), "earlier assessment without a model");
  assert.ok(!text.includes("Pojazd we wpisie Audatex: Model full"));
  assert.ok(!text.includes("Pojazd we wpisie Audatex: Model new"));
});

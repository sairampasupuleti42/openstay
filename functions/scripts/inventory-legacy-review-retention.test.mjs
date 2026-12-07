import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
  parseArguments,
  runInventory,
  validateExecutionOptions,
} from "./inventory-legacy-review-retention.mjs";

const projectId = "demo-openstay";
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
if (!emulatorHost || process.env.GCLOUD_PROJECT !== projectId) {
  throw new Error("Legacy review retention inventory tests require the demo-openstay Firestore emulator.");
}
const hostname = new URL(`http://${emulatorHost}`).hostname;
if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
  throw new Error("Legacy review retention inventory tests require a loopback emulator.");
}
const app = initializeApp({ projectId }, `review-retention-inventory-${randomUUID()}`);
const db = getFirestore(app);
const runId = randomUUID();
const references = [];
after(async () => {
  await Promise.all(references.map((reference) => reference.delete()));
  await deleteApp(app);
});

test("inventory arguments and project boundary are strict", () => {
  assert.deepEqual(parseArguments(["--project-id", projectId]), {
    projectId, pageSize: 25, maxPages: 20,
  });
  assert.throws(() => parseArguments(["--project-id", projectId, "--unknown", "x"]));
  assert.throws(() => validateExecutionOptions({
    projectId: "open-stay", emulatorHost: "127.0.0.1:8080",
  }));
  assert.throws(() => validateExecutionOptions({
    projectId, emulatorHost: "example.com:8080",
  }));
  assert.throws(() => validateExecutionOptions({
    projectId, emulatorHost: "127.0.0.1:8080", maxPages: 21,
  }));
});

test("inventory counts legacy linked deadlines without outputting record data or writing", async () => {
  const reviewId = digest(`${runId}:review`);
  const caseId = digest(`case\0stayReview\0${reviewId}`);
  const closedAt = Timestamp.fromMillis(Date.now() - 181 * 86_400_000);
  const oldDeadline = Timestamp.fromMillis(closedAt.toMillis() + 730 * 86_400_000);
  const caseRef = db.doc(`moderationCases/${caseId}`);
  const reportRef = db.doc(`reports/${digest(`${runId}:report`)}`);
  const reviewRef = db.doc(`stayReviews/${reviewId}`);
  const compactRef = db.doc(`auditLogs/${digest(`${runId}:compact`)}`);
  references.push(caseRef, reportRef, reviewRef, compactRef);
  await Promise.all([
    caseRef.set({
      caseId, targetType: "stayReview", targetId: reviewId,
      targetUid: `${runId}:author`, reviewAuthorUid: `${runId}:author`,
      reviewSubjectUid: `${runId}:subject`, requestId: digest(`${runId}:request`),
      status: "closed", resolution: "substantiated", closedAt,
      retentionAt: oldDeadline, legalHold: false,
      privateExample: "must-not-appear",
    }),
    reportRef.set({ caseId, retentionAt: oldDeadline, description: "private report text" }),
    reviewRef.set({ moderationCaseId: caseId, retentionAt: oldDeadline, text: "private review text" }),
    compactRef.set({
      reviewCaseId: caseId, action: "stay_review_appeal_retained",
      createdAt: closedAt, retentionAt: Timestamp.fromMillis(closedAt.toMillis() + 730 * 86_400_000),
      outcome: "overturned", privateExample: "must-not-appear",
    }),
  ]);
  const before = await Promise.all(references.map((reference) => reference.get()));

  const result = await runInventory({
    db, projectId, emulatorHost, pageSize: 5, maxPages: 1,
  });
  const afterSnapshots = await Promise.all(references.map((reference) => reference.get()));

  assert.equal(result.status, "complete");
  assert.equal(result.summary.closedReviewCases, 1);
  assert.equal(result.summary.legacyExtendedCaseDeadlines, 1);
  assert.equal(result.summary.knownLegacy365Or730DayDeadlines, 1);
  assert.equal(result.linkedRecords.reports.legacyExtendedDeadlines, 1);
  assert.equal(result.linkedRecords.reports.knownLegacy365Or730DayDeadlines, 1);
  assert.equal(result.linkedRecords.stayReviews.legacyExtendedDeadlines, 1);
  assert.equal(result.compactHistory.mismatchedDeadlines, 1);
  assert.equal(JSON.stringify(result).includes("must-not-appear"), false);
  assert.equal(JSON.stringify(result).includes("private report text"), false);
  assert.deepEqual(
    afterSnapshots.map((snapshot) => snapshot.data()),
    before.map((snapshot) => snapshot.data()),
  );
});

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

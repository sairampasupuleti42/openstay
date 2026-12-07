import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { initializeApp } from "firebase-admin/app";
import { FieldPath, Timestamp, getFirestore } from "firebase-admin/firestore";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const DAY_MS = 86_400_000;
const MAX_LINKED_DOCUMENTS = 50;
const CONTENT_COLLECTIONS = [
  "reports",
  "moderationActions",
  "moderationOperations",
  "reviewModerationOperations",
  "appeals",
  "appealOperations",
  "legalHoldOperations",
  "auditLogs",
];
const COMPACT_ACTIONS = new Set([
  "stay_review_appeal_retained",
  "stay_review_decision_retained",
  "stay_review_case_audit_retained",
]);
const ID_PATTERN = /^[a-f0-9]{64}$/;

export function parseArguments(args) {
  const parsed = { pageSize: 25, maxPages: 20 };
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${option}.`);
    }
    if (option === "--project-id") parsed.projectId = value;
    else if (option === "--page-size") parsed.pageSize = Number(value);
    else if (option === "--max-pages") parsed.maxPages = Number(value);
    else throw new Error(`Unsupported option: ${option}.`);
    index += 1;
  }
  if (!parsed.projectId) throw new Error("Pass --project-id demo-openstay.");
  return parsed;
}

export function validateExecutionOptions({
  projectId,
  emulatorHost,
  pageSize = 25,
  maxPages = 20,
}) {
  if (projectId !== "demo-openstay") {
    throw new Error("This inventory is restricted to the demo-openstay project.");
  }
  if (!isLoopbackEmulator(emulatorHost)) {
    throw new Error("A loopback FIRESTORE_EMULATOR_HOST is required.");
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new Error("Page size must be an integer between 1 and 100.");
  }
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 20) {
    throw new Error("Max pages must be an integer between 1 and 20.");
  }
  if (pageSize * maxPages > 500) {
    throw new Error("The inventory is limited to 500 review cases per run.");
  }
}

export async function runInventory({
  db,
  projectId,
  emulatorHost = process.env.FIRESTORE_EMULATOR_HOST,
  pageSize = 25,
  maxPages = 20,
}) {
  validateExecutionOptions({ projectId, emulatorHost, pageSize, maxPages });
  if (!db) throw new Error("A Firestore instance is required.");

  const result = {
    schemaVersion: 1,
    projectId,
    mode: "read-only-emulator",
    bounds: { pageSize, maxPages, maxCases: pageSize * maxPages },
    status: "complete",
    paginationComplete: true,
    summary: {
      scannedCases: 0,
      closedReviewCases: 0,
      malformedCaseLinks: 0,
      legacyExtendedCaseDeadlines: 0,
      knownLegacy365Or730DayDeadlines: 0,
      missingOrMalformedCaseDeadlines: 0,
      otherCaseDeadlineMismatches: 0,
      activeReviewHolds: 0,
      malformedReviewHolds: 0,
      casesWithOverLimitLinks: 0,
    },
    linkedRecords: Object.fromEntries([...CONTENT_COLLECTIONS, "stayReviews"].map((name) => [
      name,
      {
        documents: 0,
        legacyExtendedDeadlines: 0,
        knownLegacy365Or730DayDeadlines: 0,
        missingOrMalformedDeadlines: 0,
        otherMismatches: 0,
      },
    ])),
    compactHistory: {
      documents: 0,
      missingOrMalformedDeadlines: 0,
      mismatchedDeadlines: 0,
      expiredUnderActiveHold: 0,
      overLimitCases: 0,
    },
    childRecords: {
      notes: 0,
      legalHoldEvents: 0,
      appealEvents: 0,
      legacyExtendedDeadlines: 0,
      knownLegacy365Or730DayDeadlines: 0,
      missingOrMalformedDeadlines: 0,
      otherMismatches: 0,
      overLimitCases: 0,
    },
  };

  let cursor;
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    let query = db.collection("moderationCases")
      .where("targetType", "==", "stayReview")
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    result.summary.scannedCases += page.size;
    for (const snapshot of page.docs) {
      const caseData = snapshot.data();
      if (caseData["status"] !== "closed") continue;
      result.summary.closedReviewCases += 1;
      const link = validateReviewCase(snapshot.id, caseData);
      if (!link.valid) {
        result.summary.malformedCaseLinks += 1;
        continue;
      }

      const expectedContentDeadline = Timestamp.fromMillis(
        caseData["closedAt"].toMillis() + 180 * DAY_MS,
      );
      const expectedLegacyDeadline = ["substantiated", "unsubstantiated"].includes(
        caseData["resolution"],
      )
        ? Timestamp.fromMillis(
          caseData["closedAt"].toMillis()
            + (caseData["resolution"] === "substantiated" ? 730 : 365) * DAY_MS,
        )
        : null;
      const caseDeadline = caseData["retentionAt"];
      if (!(caseDeadline instanceof Timestamp)) {
        result.summary.missingOrMalformedCaseDeadlines += 1;
      } else if (caseDeadline.toMillis() > expectedContentDeadline.toMillis()) {
        result.summary.legacyExtendedCaseDeadlines += 1;
        if (expectedLegacyDeadline
            && caseDeadline.toMillis() === expectedLegacyDeadline.toMillis()) {
          result.summary.knownLegacy365Or730DayDeadlines += 1;
        }
      } else if (caseDeadline.toMillis() !== expectedContentDeadline.toMillis()) {
        result.summary.otherCaseDeadlineMismatches += 1;
      }
      if (caseData["legalHold"] === true) result.summary.activeReviewHolds += 1;
      else if (typeof caseData["legalHold"] !== "boolean") {
        result.summary.malformedReviewHolds += 1;
      }

      const linked = await Promise.all([
        ...CONTENT_COLLECTIONS.map((name) => db.collection(name)
          .where("caseId", "==", snapshot.id)
          .limit(MAX_LINKED_DOCUMENTS + 1)
          .get()),
        db.collection("stayReviews")
          .where("moderationCaseId", "==", snapshot.id)
          .limit(MAX_LINKED_DOCUMENTS + 1)
          .get(),
        snapshot.ref.collection("notes").limit(MAX_LINKED_DOCUMENTS + 1).get(),
        snapshot.ref.collection("legalHoldEvents").limit(MAX_LINKED_DOCUMENTS + 1).get(),
      ]);
      const linkedCollections = linked.slice(0, CONTENT_COLLECTIONS.length);
      const reviews = linked[CONTENT_COLLECTIONS.length];
      let overLimit = false;
      for (let index = 0; index < CONTENT_COLLECTIONS.length; index += 1) {
        const name = CONTENT_COLLECTIONS[index];
        const records = linkedCollections[index].docs;
        if (records.length > MAX_LINKED_DOCUMENTS) {
          overLimit = true;
        }
        for (const record of records.slice(0, MAX_LINKED_DOCUMENTS)) {
          const data = record.data();
          if (name === "auditLogs" && data["action"] === "stay_review_permanently_deleted"
              && data["retentionAt"] == null) continue;
          result.linkedRecords[name].documents += 1;
          compareDeadline(
            result.linkedRecords[name],
            data["retentionAt"],
            expectedContentDeadline,
            expectedLegacyDeadline,
          );
        }
      }
      if (reviews.docs.length > MAX_LINKED_DOCUMENTS) {
        overLimit = true;
      }
      for (const review of reviews.docs.slice(0, MAX_LINKED_DOCUMENTS)) {
        result.linkedRecords.stayReviews.documents += 1;
        compareDeadline(
          result.linkedRecords.stayReviews,
          review.data()["retentionAt"],
          expectedContentDeadline,
          expectedLegacyDeadline,
        );
      }
      const [notes, holdEvents] = linked.slice(-2);
      for (const note of notes.docs.slice(0, MAX_LINKED_DOCUMENTS)) {
        result.childRecords.notes += 1;
        compareDeadline(
          result.childRecords,
          note.data()["retentionAt"],
          expectedContentDeadline,
          expectedLegacyDeadline,
        );
      }
      for (const event of holdEvents.docs.slice(0, MAX_LINKED_DOCUMENTS)) {
        result.childRecords.legalHoldEvents += 1;
        compareDeadline(
          result.childRecords,
          event.data()["retentionAt"],
          expectedContentDeadline,
          expectedLegacyDeadline,
        );
      }
      if (notes.size > MAX_LINKED_DOCUMENTS || holdEvents.size > MAX_LINKED_DOCUMENTS) overLimit = true;

      const compact = await db.collection("auditLogs")
        .where("reviewCaseId", "==", snapshot.id)
        .limit(MAX_LINKED_DOCUMENTS + 1)
        .get();
      if (compact.size > MAX_LINKED_DOCUMENTS) {
        result.compactHistory.overLimitCases += 1;
        overLimit = true;
      }
      for (const record of compact.docs.slice(0, MAX_LINKED_DOCUMENTS)) {
        const data = record.data();
        if (!COMPACT_ACTIONS.has(data["action"])) continue;
        result.compactHistory.documents += 1;
        const createdAt = data["createdAt"];
        const retentionAt = data["retentionAt"];
        if (!(createdAt instanceof Timestamp) || !(retentionAt instanceof Timestamp)) {
          result.compactHistory.missingOrMalformedDeadlines += 1;
          continue;
        }
        const expectedMetadataDeadline = Timestamp.fromMillis(
          createdAt.toMillis() + 365 * DAY_MS,
        );
        if (retentionAt.toMillis() !== expectedMetadataDeadline.toMillis()) {
          result.compactHistory.mismatchedDeadlines += 1;
        }
        if (caseData["legalHold"] === true
            && retentionAt.toMillis() <= Date.now()) {
          result.compactHistory.expiredUnderActiveHold += 1;
        }
      }
      const appealRecords = linkedCollections[CONTENT_COLLECTIONS.indexOf("appeals")].docs;
      const boundedAppeals = appealRecords.slice(0, MAX_LINKED_DOCUMENTS);
      let remainingAppealEventBudget = MAX_LINKED_DOCUMENTS;
      for (const appeal of boundedAppeals) {
        const events = await appeal.ref.collection("events")
          .limit(remainingAppealEventBudget + 1)
          .get();
        const countedEvents = Math.min(events.size, remainingAppealEventBudget);
        result.childRecords.appealEvents += countedEvents;
        remainingAppealEventBudget -= countedEvents;
        if (events.size > countedEvents) overLimit = true;
      }
      if (overLimit) result.summary.casesWithOverLimitLinks += 1;
    }
    if (page.size < pageSize) break;
    cursor = page.docs[page.docs.length - 1];
    if (pageNumber === maxPages - 1) {
      result.status = "incomplete";
      result.paginationComplete = false;
    }
  }
  return result;
}

function validateReviewCase(caseId, data) {
  const targetId = data["targetId"];
  const authorUid = data["reviewAuthorUid"];
  const subjectUid = data["reviewSubjectUid"];
  const retainedShell = data["retentionState"] === "review_metadata_only";
  const valid = data["caseId"] === caseId
    && typeof targetId === "string"
    && ID_PATTERN.test(targetId)
    && digest(`case\0stayReview\0${targetId}`) === caseId
    && typeof authorUid === "string"
    && authorUid.length > 0
    && data["targetUid"] === authorUid
    && typeof subjectUid === "string"
    && subjectUid.length > 0
    && subjectUid !== authorUid
    && (retainedShell
      ? data["requestId"] === null && data["reporterUids"] === null
        && data["conflictUids"] === null && typeof data["legalHold"] === "boolean"
      : typeof data["requestId"] === "string" && ID_PATTERN.test(data["requestId"]))
    && data["closedAt"] instanceof Timestamp
    && (retainedShell
      ? data["resolution"] == null
      : ["substantiated", "unsubstantiated"].includes(data["resolution"]));
  return { valid };
}

function compareDeadline(summary, value, expected, legacyExpected) {
  if (!(value instanceof Timestamp)) {
    summary.missingOrMalformedDeadlines += 1;
  } else if (value.toMillis() > expected.toMillis()) {
    summary.legacyExtendedDeadlines += 1;
    if (legacyExpected && value.toMillis() === legacyExpected.toMillis()) {
      summary.knownLegacy365Or730DayDeadlines += 1;
    }
  } else if (value.toMillis() !== expected.toMillis()) {
    summary.otherMismatches += 1;
  }
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function isLoopbackEmulator(host) {
  if (typeof host !== "string" || !host.trim()) return false;
  try {
    const hostname = new URL(`http://${host}`).hostname;
    return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

async function main() {
  try {
    const options = parseArguments(process.argv.slice(2));
    validateExecutionOptions({
      ...options,
      emulatorHost: process.env.FIRESTORE_EMULATOR_HOST,
    });
    const app = initializeApp({ projectId: options.projectId });
    try {
      const inventory = await runInventory({
        ...options,
        db: getFirestore(app),
        emulatorHost: process.env.FIRESTORE_EMULATOR_HOST,
      });
      process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`);
    } finally {
      await app.delete();
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Inventory failed."}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}

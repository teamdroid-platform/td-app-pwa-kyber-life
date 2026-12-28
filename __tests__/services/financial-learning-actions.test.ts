const mockGetUser = jest.fn();
const mockRequireUserId = jest.fn();
const mockRevalidatePath = jest.fn();

const mockGetScannerTransactionById = jest.fn();
const mockMapAndConfirmTransaction = jest.fn();
const mockCreateTransaction = jest.fn();

const mockGetPersonalRules = jest.fn();
const mockSendScannerConfirmationFeedback = jest.fn();
const mockSendAiCaptureFeedback = jest.fn();
const mockUndoRule = jest.fn();
const mockUndoSince = jest.fn();
const mockRehabilitateRule = jest.fn();

const actualBackgroundTask = jest.requireActual<{
    runInBackground: (task: () => Promise<void>) => void;
}>("@/lib/background-task");
const mockRunInBackground = jest.fn((task: () => Promise<void>) => {
    actualBackgroundTask.runInBackground(task);
});

jest.mock("@/infrastructure/supabase/server", () => ({
    createClient: jest.fn(async () => ({
        auth: {
            getUser: () => mockGetUser(),
        },
    })),
}));

jest.mock("@/infrastructure/supabase/auth-user", () => ({
    requireUserId: () => mockRequireUserId(),
}));

jest.mock("next/cache", () => ({
    revalidatePath: (path: string) => mockRevalidatePath(path),
}));

jest.mock("@/lib/background-task", () => ({
    runInBackground: (task: () => Promise<void>) => mockRunInBackground(task),
}));

jest.mock("@/infrastructure/container", () => ({
    financialInboxService: {
        getScannerTransactionById: (...args: unknown[]) => mockGetScannerTransactionById(...args),
        mapAndConfirmTransaction: (...args: unknown[]) => mockMapAndConfirmTransaction(...args),
    },
    financialTransactionService: {
        createTransaction: (...args: unknown[]) => mockCreateTransaction(...args),
    },
    financialLearningService: {
        getPersonalRules: (...args: unknown[]) => mockGetPersonalRules(...args),
        sendScannerConfirmationFeedback: (...args: unknown[]) =>
            mockSendScannerConfirmationFeedback(...args),
        sendAiCaptureFeedback: (...args: unknown[]) => mockSendAiCaptureFeedback(...args),
        undoRule: (...args: unknown[]) => mockUndoRule(...args),
        undoSince: (...args: unknown[]) => mockUndoSince(...args),
        rehabilitateRule: (...args: unknown[]) => mockRehabilitateRule(...args),
    },
}));

import { mapInboxTransactionAction } from "@/app/actions/financial-inbox";
import { createTransactionAction } from "@/app/actions/financial-transactions";
import {
    getLearningRulesAction,
    undoLearningRuleAction,
    undoLearningSinceAction,
    rehabilitateLearningRuleAction,
} from "@/app/actions/financial-learning";
import type {
    FinancialScannerTransaction,
    FinancialTransaction,
} from "@/domain/entities/financial";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import type { LearningUndoResponse } from "@/infrastructure/n8n/financial-learning-client";

const USER_ID = "11111111-1111-4111-a111-111111111111";
const SCANNER_TX_ID = "22222222-2222-4222-a222-222222222222";
const RULE_ID = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";

const baseScannerTx: FinancialScannerTransaction = {
    id: SCANNER_TX_ID,
    ownerUserId: USER_ID,
    originId: "gmail-msg-1",
    merchant: "PRIMAX ECUADOR",
    type: "EXPENSE",
    category: "Otros",
    description: "COMPRA EN COMERCIO",
    accounts: [],
    rawExtraction: { merchant: "PRIMAX ECUADOR", type: "expense" },
    appliedRuleIds: [RULE_ID],
    status: "DETECTED",
    createdAt: "2026-12-27T00:00:00.000Z",
    updatedAt: "2026-12-27T00:00:00.000Z",
    isDeleted: false,
};

const baseConfirmedTx: FinancialTransaction = {
    id: "33333333-3333-4333-a333-333333333333",
    ownerUserId: USER_ID,
    type: "EXPENSE",
    status: "CONFIRMED",
    amount: 25,
    currency: "USD",
    merchant: "Primax",
    description: "Compra de combustible",
    possibleDuplicate: false,
    date: "2026-12-27T12:00:00.000Z",
    createdAt: "2026-12-27T12:00:00.000Z",
    updatedAt: "2026-12-27T12:00:00.000Z",
    isDeleted: false,
};

const baseRule: FinancialLearningRule = {
    id: RULE_ID,
    scope: "PERSONAL",
    ownerUserId: USER_ID,
    ruleType: "MERCHANT_ALIAS",
    patternKey: "primax",
    matchCriteria: {},
    resolutionPayload: { canonical_merchant_name: "Primax" },
    status: "ACTIVE",
    confidenceScore: 1,
    confirmationCount: 2,
    hitCount: 5,
    contradictionCount: 0,
    promotedFromConsensus: false,
    version: 1,
    createdAt: "2026-12-27T00:00:00.000Z",
    updatedAt: "2026-12-27T00:00:00.000Z",
};

const flushMicrotasks = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
    mockRequireUserId.mockResolvedValue(USER_ID);
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe("mapInboxTransactionAction learning integration", () => {
    it("reads scannerTx before confirming and dispatches feedback via runInBackground even if ingest rejects", async () => {
        mockGetScannerTransactionById.mockResolvedValue(baseScannerTx);
        mockMapAndConfirmTransaction.mockResolvedValue(baseConfirmedTx);
        mockSendScannerConfirmationFeedback.mockRejectedValue(new Error("n8n offline"));

        const result = await mapInboxTransactionAction({
            scannerTransactionId: SCANNER_TX_ID,
            description: "Compra de combustible",
            categoryName: "Combustible",
            institutionName: "Primax",
            type: "EXPENSE",
        });

        expect(result).toEqual({ success: true, data: baseConfirmedTx });
        expect(mockGetScannerTransactionById).toHaveBeenCalledWith(SCANNER_TX_ID, USER_ID);
        expect(mockGetScannerTransactionById.mock.invocationCallOrder[0]).toBeLessThan(
            mockMapAndConfirmTransaction.mock.invocationCallOrder[0],
        );
        expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/scans");
        expect(mockRunInBackground).toHaveBeenCalledTimes(1);

        await flushMicrotasks();

        expect(mockSendScannerConfirmationFeedback).toHaveBeenCalledWith({
            userId: USER_ID,
            scannerTx: baseScannerTx,
            confirmedTx: baseConfirmedTx,
            submittedCategoryName: "Combustible",
            submittedInstitutionName: "Primax",
        });
        expect(console.warn).toHaveBeenCalledWith(
            "[background-task] task failed:",
            expect.any(Error),
        );
    });

    it("does not dispatch feedback when scannerTx cannot be loaded before confirmation", async () => {
        mockGetScannerTransactionById.mockRejectedValue(new Error("read failed"));
        mockMapAndConfirmTransaction.mockResolvedValue(baseConfirmedTx);

        const result = await mapInboxTransactionAction({
            scannerTransactionId: SCANNER_TX_ID,
            description: "Compra de combustible",
        });

        expect(result).toEqual({ success: true, data: baseConfirmedTx });
        expect(mockRunInBackground).not.toHaveBeenCalled();
        expect(mockSendScannerConfirmationFeedback).not.toHaveBeenCalled();
    });

    it("resolves immediately without blocking even when the learning ingest endpoint hangs", async () => {
        mockGetScannerTransactionById.mockResolvedValue(baseScannerTx);
        mockMapAndConfirmTransaction.mockResolvedValue(baseConfirmedTx);
        // Never-resolving promise simulates an unresponsive / hung n8n endpoint.
        mockSendScannerConfirmationFeedback.mockReturnValue(new Promise<void>(() => {}));

        const result = await mapInboxTransactionAction({
            scannerTransactionId: SCANNER_TX_ID,
            description: "Compra de combustible",
        });

        expect(result).toEqual({ success: true, data: baseConfirmedTx });
        expect(mockRunInBackground).toHaveBeenCalledTimes(1);
    });
});

describe("createTransactionAction learning integration", () => {
    const baseInput = {
        type: "EXPENSE",
        status: "MANUAL",
        description: "Café en Sweet & Coffee",
        amount: 6.5,
        currency: "USD",
        date: "2026-12-27T14:00:00.000Z",
        categoryName: "Alimentación",
        institutionName: "Sweet & Coffee",
    };

    const sampleExtraction = {
        type: "expense",
        merchant_name: "Sweet & Coffee",
        learning_trace: {
            raw_extraction: { merchant_name: "sweet and coffee" },
            applied_rule_ids: [RULE_ID],
        },
    };

    it.each(["AI_TEXT", "AI_VOICE"] as const)(
        "dispatches sendAiCaptureFeedback via runInBackground when originStats.source is %s and extraction is a plain object",
        async (source) => {
            mockCreateTransaction.mockResolvedValue(baseConfirmedTx);
            mockSendAiCaptureFeedback.mockRejectedValue(new Error("ingest boom"));

            const result = await createTransactionAction({
                ...baseInput,
                originStats: {
                    source,
                    extraction: sampleExtraction,
                },
            });

            expect(result).toEqual({ success: true, data: baseConfirmedTx });
            expect(mockRunInBackground).toHaveBeenCalledTimes(1);

            await flushMicrotasks();

            expect(mockSendAiCaptureFeedback).toHaveBeenCalledWith({
                userId: USER_ID,
                extraction: sampleExtraction,
                confirmedTx: baseConfirmedTx,
                submittedCategoryName: "Alimentación",
                submittedInstitutionName: "Sweet & Coffee",
            });
            expect(console.warn).toHaveBeenCalledWith(
                "[background-task] task failed:",
                expect.any(Error),
            );
        },
    );

    it("does not dispatch feedback for manual transactions or invalid extraction shapes", async () => {
        mockCreateTransaction.mockResolvedValue(baseConfirmedTx);

        await createTransactionAction(baseInput);
        await createTransactionAction({
            ...baseInput,
            originStats: { source: "MANUAL", extraction: sampleExtraction },
        });
        await createTransactionAction({
            ...baseInput,
            originStats: { source: "AI_TEXT", extraction: null },
        });
        await createTransactionAction({
            ...baseInput,
            originStats: { source: "AI_VOICE", extraction: [sampleExtraction] },
        });

        await flushMicrotasks();

        expect(mockRunInBackground).not.toHaveBeenCalled();
        expect(mockSendAiCaptureFeedback).not.toHaveBeenCalled();
    });

    it("resolves AI capture save immediately without blocking even when the learning ingest endpoint hangs", async () => {
        mockCreateTransaction.mockResolvedValue(baseConfirmedTx);
        mockSendAiCaptureFeedback.mockReturnValue(new Promise<void>(() => {}));

        const result = await createTransactionAction({
            ...baseInput,
            originStats: {
                source: "AI_VOICE",
                extraction: sampleExtraction,
            },
        });

        expect(result).toEqual({ success: true, data: baseConfirmedTx });
        expect(mockRunInBackground).toHaveBeenCalledTimes(1);
    });
});

describe("financial-learning Server Actions", () => {
    describe("getLearningRulesAction", () => {
        it("returns personal rules scoped to requireUserId()", async () => {
            mockGetPersonalRules.mockResolvedValue([baseRule]);

            const result = await getLearningRulesAction();

            expect(result).toEqual({ success: true, data: [baseRule] });
            expect(mockRequireUserId).toHaveBeenCalledTimes(1);
            expect(mockGetPersonalRules).toHaveBeenCalledWith(USER_ID);
        });

        it("returns { success: false, error } when auth or service fails", async () => {
            mockRequireUserId.mockRejectedValueOnce(new Error("Unauthorized"));

            const result = await getLearningRulesAction();

            expect(result).toEqual({ success: false, error: "Unauthorized" });
            expect(mockGetPersonalRules).not.toHaveBeenCalled();
        });
    });

    describe("undoLearningRuleAction", () => {
        const undoResponse: LearningUndoResponse = {
            success: true,
            mode: "rule",
            affectedRuleIds: [RULE_ID],
            rulesUpdated: 1,
            detectedRecalculated: 2,
        };

        it("defaults action to suppress, reloads rules, and revalidates settings and scans", async () => {
            mockUndoRule.mockResolvedValue(undoResponse);
            mockGetPersonalRules.mockResolvedValue([{ ...baseRule, status: "SUPPRESSED" }]);

            const result = await undoLearningRuleAction({ ruleId: RULE_ID });

            expect(mockUndoRule).toHaveBeenCalledWith(USER_ID, RULE_ID, "suppress");
            expect(mockGetPersonalRules).toHaveBeenCalledWith(USER_ID);
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/settings");
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/scans");
            expect(result).toEqual({
                success: true,
                data: {
                    result: undoResponse,
                    rules: [{ ...baseRule, status: "SUPPRESSED" }],
                },
            });
        });

        it("passes explicit revert_previous action", async () => {
            mockUndoRule.mockResolvedValue(undoResponse);
            mockGetPersonalRules.mockResolvedValue([baseRule]);

            const result = await undoLearningRuleAction({
                ruleId: RULE_ID,
                action: "revert_previous",
            });

            expect(result.success).toBe(true);
            expect(mockUndoRule).toHaveBeenCalledWith(USER_ID, RULE_ID, "revert_previous");
        });

        it("rejects invalid UUID without calling service or revalidating", async () => {
            const result = await undoLearningRuleAction({ ruleId: "not-a-uuid" });

            expect(result.success).toBe(false);
            if (!result.success) {
                expect(result.error).toMatch(/validation failed/i);
            }
            expect(mockUndoRule).not.toHaveBeenCalled();
            expect(mockRevalidatePath).not.toHaveBeenCalled();
        });

        it("revalidates settings and scans even if getPersonalRules throws after undoRule succeeds", async () => {
            mockUndoRule.mockResolvedValue(undoResponse);
            mockGetPersonalRules.mockRejectedValueOnce(new Error("reload failed"));

            const result = await undoLearningRuleAction({ ruleId: RULE_ID });

            expect(result).toEqual({ success: false, error: "reload failed" });
            expect(mockUndoRule).toHaveBeenCalledWith(USER_ID, RULE_ID, "suppress");
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/settings");
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/scans");
        });
    });

    describe("undoLearningSinceAction", () => {
        const undoSinceResponse: LearningUndoResponse = {
            success: true,
            mode: "since",
            affectedRuleIds: [RULE_ID],
            rulesUpdated: 1,
            detectedRecalculated: 3,
        };

        it("normalizes since to ISO string, defaults suppressCreated to true, reloads rules, and revalidates", async () => {
            mockUndoSince.mockResolvedValue(undoSinceResponse);
            mockGetPersonalRules.mockResolvedValue([baseRule]);

            const rawDate = "2026-12-27T09:30:00-05:00";
            const expectedIso = new Date(rawDate).toISOString();

            const result = await undoLearningSinceAction({ since: rawDate });

            expect(mockUndoSince).toHaveBeenCalledWith(USER_ID, expectedIso, true);
            expect(mockGetPersonalRules).toHaveBeenCalledWith(USER_ID);
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/settings");
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/scans");
            expect(result).toEqual({
                success: true,
                data: {
                    result: undoSinceResponse,
                    rules: [baseRule],
                },
            });
        });

        it("passes explicit suppressCreated: false and rejects invalid dates", async () => {
            mockUndoSince.mockResolvedValue(undoSinceResponse);
            mockGetPersonalRules.mockResolvedValue([]);

            const okResult = await undoLearningSinceAction({
                since: "2026-12-27",
                suppressCreated: false,
            });
            expect(okResult.success).toBe(true);
            expect(mockUndoSince).toHaveBeenCalledWith(
                USER_ID,
                new Date("2026-12-27").toISOString(),
                false,
            );

            jest.clearAllMocks();
            const badResult = await undoLearningSinceAction({ since: "invalid-date" });
            expect(badResult.success).toBe(false);
            expect(mockUndoSince).not.toHaveBeenCalled();
            expect(mockRevalidatePath).not.toHaveBeenCalled();
        });
    });

    describe("rehabilitateLearningRuleAction", () => {
        it("validates UUID, calls rehabilitateRule, reloads rules, and revalidates settings and scans", async () => {
            mockRehabilitateRule.mockResolvedValue({ success: true, rule: { id: RULE_ID } });
            mockGetPersonalRules.mockResolvedValue([baseRule]);

            const result = await rehabilitateLearningRuleAction({ ruleId: RULE_ID });

            expect(mockRehabilitateRule).toHaveBeenCalledWith(USER_ID, RULE_ID);
            expect(mockGetPersonalRules).toHaveBeenCalledWith(USER_ID);
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/settings");
            expect(mockRevalidatePath).toHaveBeenCalledWith("/financial/scans");
            expect(result).toEqual({
                success: true,
                data: { rules: [baseRule] },
            });
        });

        it("rejects invalid UUID without calling service or revalidating", async () => {
            const result = await rehabilitateLearningRuleAction({ ruleId: "bad-id" });

            expect(result.success).toBe(false);
            expect(mockRehabilitateRule).not.toHaveBeenCalled();
            expect(mockRevalidatePath).not.toHaveBeenCalled();
        });
    });
});

import { InMemoryFinancialLearningRuleRepository } from "@/infrastructure/repositories/financial-learning-in-memory";
import { SupabaseFinancialLearningRuleRepository } from "@/infrastructure/repositories/supabase/supabase-financial-learning-rule-repository";
import { SupabaseFinancialScannerTransactionRepository } from "@/infrastructure/repositories/supabase/supabase-financial-scanner-transaction-repository";
import type { FinancialScannerTransaction } from "@/domain/entities/financial";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";

jest.mock("@/infrastructure/supabase/service-role", () => ({
    createServiceRoleClient: jest.fn(),
}));

jest.mock("@/infrastructure/supabase/server", () => ({
    createClient: jest.fn(),
}));

import { createClient } from "@/infrastructure/supabase/server";
import { createServiceRoleClient } from "@/infrastructure/supabase/service-role";

const USER_A = "11111111-1111-4111-a111-111111111111";
const USER_B = "22222222-2222-4222-a222-222222222222";
const RULE_ID = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";

function makeRule(overrides: Partial<FinancialLearningRule> = {}): FinancialLearningRule {
    return {
        id: RULE_ID,
        scope: "PERSONAL",
        ownerUserId: USER_A,
        ruleType: "MERCHANT_ALIAS",
        patternKey: "primax ecuador",
        matchCriteria: { raw_sample: "PRIMAX ECUADOR" },
        resolutionPayload: {
            canonical_merchant_name: "Primax",
            default_category_name: "Combustible",
            forced_tx_type: "expense",
            default_title: "Compra de combustible",
        },
        status: "ACTIVE",
        confidenceScore: 1,
        confirmationCount: 2,
        hitCount: 4,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 2,
        createdAt: "2026-12-26T10:00:00.000Z",
        updatedAt: "2026-12-27T10:00:00.000Z",
        ...overrides,
    };
}

function mockServiceRoleReturn(client: { from: jest.Mock }): void {
    jest.mocked(createServiceRoleClient).mockReturnValue(
        client as unknown as ReturnType<typeof createServiceRoleClient>,
    );
}

describe("FinancialLearningRuleRepository", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("InMemory filtra estrictamente por PERSONAL y ownerUserId, ordenado por updatedAt DESC", async () => {
        const repo = new InMemoryFinancialLearningRuleRepository([
            makeRule({ id: "r-old", ownerUserId: USER_A, updatedAt: "2026-12-25T10:00:00.000Z" }),
            makeRule({ id: "r-new", ownerUserId: USER_A, updatedAt: "2026-12-27T12:00:00.000Z" }),
            makeRule({ id: "r-other", ownerUserId: USER_B }),
            makeRule({ id: "r-global", scope: "GLOBAL", ownerUserId: null }),
        ]);

        const list = await repo.findPersonalByOwnerId(USER_A);
        expect(list.map((r) => r.id)).toEqual(["r-new", "r-old"]);

        expect(await repo.findPersonalById("r-new", USER_A)).not.toBeNull();
        expect(await repo.findPersonalById("r-other", USER_A)).toBeNull();
        expect(await repo.findPersonalById("r-global", USER_A)).toBeNull();
        expect(await repo.findPersonalById("missing", USER_A)).toBeNull();
    });

    it("Supabase findPersonalByOwnerId usa service-role, filtra scope=PERSONAL y owner_user_id, ordena updated_at DESC y mapea snake_case a camelCase", async () => {
        const orderMock = jest.fn().mockResolvedValue({
            data: [
                {
                    id: RULE_ID,
                    scope: "PERSONAL",
                    owner_user_id: USER_A,
                    rule_type: "MERCHANT_ALIAS",
                    pattern_key: "primax ecuador",
                    match_criteria: { raw_sample: "PRIMAX ECUADOR" },
                    resolution_payload: { canonical_merchant_name: "Primax" },
                    status: "ACTIVE",
                    confidence_score: "0.75",
                    confirmation_count: 2,
                    hit_count: 5,
                    contradiction_count: 1,
                    promoted_from_consensus: false,
                    version: 3,
                    created_at: "2026-12-26T10:00:00.000Z",
                    updated_at: "2026-12-27T12:00:00.000Z",
                },
            ],
            error: null,
        });
        const eqOwnerMock = jest.fn().mockReturnValue({ order: orderMock });
        const eqScopeMock = jest.fn().mockReturnValue({ eq: eqOwnerMock });
        const selectMock = jest.fn().mockReturnValue({ eq: eqScopeMock });
        const fromMock = jest.fn().mockReturnValue({ select: selectMock });
        mockServiceRoleReturn({ from: fromMock });

        const repo = new SupabaseFinancialLearningRuleRepository();
        const result = await repo.findPersonalByOwnerId(USER_A);

        expect(fromMock).toHaveBeenCalledWith("financial_learning_rules");
        expect(selectMock).toHaveBeenCalledWith("*");
        expect(eqScopeMock).toHaveBeenCalledWith("scope", "PERSONAL");
        expect(eqOwnerMock).toHaveBeenCalledWith("owner_user_id", USER_A);
        expect(orderMock).toHaveBeenCalledWith("updated_at", { ascending: false });
        expect(result).toHaveLength(1);
        expect(result[0]).toEqual({
            id: RULE_ID,
            scope: "PERSONAL",
            ownerUserId: USER_A,
            ruleType: "MERCHANT_ALIAS",
            patternKey: "primax ecuador",
            matchCriteria: { raw_sample: "PRIMAX ECUADOR" },
            resolutionPayload: { canonical_merchant_name: "Primax" },
            status: "ACTIVE",
            confidenceScore: 0.75,
            confirmationCount: 2,
            hitCount: 5,
            contradictionCount: 1,
            promotedFromConsensus: false,
            version: 3,
            createdAt: "2026-12-26T10:00:00.000Z",
            updatedAt: "2026-12-27T12:00:00.000Z",
        });
    });

    it("Supabase findPersonalByOwnerId lanza error si Supabase devuelve error", async () => {
        const dbError = new Error("connection failed");
        const orderMock = jest.fn().mockResolvedValue({ data: null, error: dbError });
        const eqOwnerMock = jest.fn().mockReturnValue({ order: orderMock });
        const eqScopeMock = jest.fn().mockReturnValue({ eq: eqOwnerMock });
        const selectMock = jest.fn().mockReturnValue({ eq: eqScopeMock });
        const fromMock = jest.fn().mockReturnValue({ select: selectMock });
        mockServiceRoleReturn({ from: fromMock });

        const repo = new SupabaseFinancialLearningRuleRepository();
        await expect(repo.findPersonalByOwnerId(USER_A)).rejects.toThrow("connection failed");
    });

    it("Supabase findPersonalById acota por id, scope=PERSONAL y owner_user_id usando maybeSingle", async () => {
        const maybeSingleMock = jest.fn().mockResolvedValue({
            data: {
                id: RULE_ID,
                scope: "PERSONAL",
                owner_user_id: USER_A,
                rule_type: "ACCOUNT_MAPPING",
                pattern_key: "acct|pichincha|****1234",
                match_criteria: null,
                resolution_payload: null,
                status: "SUPPRESSED",
                confidence_score: null,
                confirmation_count: null,
                hit_count: null,
                contradiction_count: null,
                promoted_from_consensus: true,
                version: null,
                created_at: "2026-12-26T10:00:00.000Z",
                updated_at: "2026-12-27T12:00:00.000Z",
            },
            error: null,
        });
        const eqOwnerMock = jest.fn().mockReturnValue({ maybeSingle: maybeSingleMock });
        const eqScopeMock = jest.fn().mockReturnValue({ eq: eqOwnerMock });
        const eqIdMock = jest.fn().mockReturnValue({ eq: eqScopeMock });
        const selectMock = jest.fn().mockReturnValue({ eq: eqIdMock });
        const fromMock = jest.fn().mockReturnValue({ select: selectMock });
        mockServiceRoleReturn({ from: fromMock });

        const repo = new SupabaseFinancialLearningRuleRepository();
        const result = await repo.findPersonalById(RULE_ID, USER_A);

        expect(fromMock).toHaveBeenCalledWith("financial_learning_rules");
        expect(selectMock).toHaveBeenCalledWith("*");
        expect(eqIdMock).toHaveBeenCalledWith("id", RULE_ID);
        expect(eqScopeMock).toHaveBeenCalledWith("scope", "PERSONAL");
        expect(eqOwnerMock).toHaveBeenCalledWith("owner_user_id", USER_A);
        expect(maybeSingleMock).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
            id: RULE_ID,
            scope: "PERSONAL",
            ownerUserId: USER_A,
            ruleType: "ACCOUNT_MAPPING",
            patternKey: "acct|pichincha|****1234",
            matchCriteria: {},
            resolutionPayload: {},
            status: "SUPPRESSED",
            confidenceScore: 1,
            confirmationCount: 0,
            hitCount: 0,
            contradictionCount: 0,
            promotedFromConsensus: true,
            version: 1,
            createdAt: "2026-12-26T10:00:00.000Z",
            updatedAt: "2026-12-27T12:00:00.000Z",
        });
    });

    it("Supabase findPersonalById devuelve null cuando no hay datos y lanza error si Supabase devuelve error", async () => {
        const maybeSingleMock = jest
            .fn()
            .mockResolvedValueOnce({ data: null, error: null })
            .mockResolvedValueOnce({ data: null, error: new Error("boom") });
        const eqOwnerMock = jest.fn().mockReturnValue({ maybeSingle: maybeSingleMock });
        const eqScopeMock = jest.fn().mockReturnValue({ eq: eqOwnerMock });
        const eqIdMock = jest.fn().mockReturnValue({ eq: eqScopeMock });
        const selectMock = jest.fn().mockReturnValue({ eq: eqIdMock });
        const fromMock = jest.fn().mockReturnValue({ select: selectMock });
        mockServiceRoleReturn({ from: fromMock });

        const repo = new SupabaseFinancialLearningRuleRepository();
        expect(await repo.findPersonalById(RULE_ID, USER_B)).toBeNull();
        await expect(repo.findPersonalById(RULE_ID, USER_B)).rejects.toThrow("boom");
    });
});

function mockServerClientReturn(client: { from: jest.Mock }): void {
    jest.mocked(createClient).mockResolvedValue(
        client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
}

describe("SupabaseFinancialScannerTransactionRepository learning column compatibility", () => {
    const TX_ID = "33333333-3333-4333-a333-333333333333";

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("reads raw_extraction and applied_rule_ids in findById", async () => {
        const singleMock = jest.fn().mockResolvedValue({
            data: {
                id: TX_ID,
                owner_user_id: USER_A,
                execution_id: "exec-1",
                hash: "hash-1",
                amount: "42.50",
                currency: "USD",
                merchant: "PRIMAX",
                date: "2026-12-27T10:00:00.000Z",
                type: "EXPENSE",
                category: "Combustible",
                description: "Compra",
                summary: null,
                related_transaction_hint: null,
                origin_id: "gmail-1",
                origin_stats: null,
                accounts: [],
                raw_extraction: { merchant: "PRIMAX ECUADOR" },
                applied_rule_ids: [RULE_ID],
                status: "DETECTED",
                created_at: "2026-12-27T10:00:00.000Z",
                updated_at: "2026-12-27T10:00:00.000Z",
            },
            error: null,
        });
        const eqMock = jest.fn().mockReturnValue({ single: singleMock });
        const selectMock = jest.fn().mockReturnValue({ eq: eqMock });
        const fromMock = jest.fn().mockReturnValue({ select: selectMock });
        mockServerClientReturn({ from: fromMock });

        const repo = new SupabaseFinancialScannerTransactionRepository();
        const found = await repo.findById(TX_ID);

        expect(fromMock).toHaveBeenCalledWith("financial_scanner_transactions");
        expect(found?.rawExtraction).toEqual({ merchant: "PRIMAX ECUADOR" });
        expect(found?.appliedRuleIds).toEqual([RULE_ID]);
    });

    it("does not send raw_extraction or applied_rule_ids in update()", async () => {
        const singleMock = jest.fn().mockResolvedValue({
            data: {
                id: TX_ID,
                owner_user_id: USER_A,
                status: "CONFIRMED",
                created_at: "2026-12-27T10:00:00.000Z",
                updated_at: "2026-12-27T10:05:00.000Z",
            },
            error: null,
        });
        const selectMock = jest.fn().mockReturnValue({ single: singleMock });
        const eqMock = jest.fn().mockReturnValue({ select: selectMock });
        const updateMock = jest.fn().mockReturnValue({ eq: eqMock });
        const fromMock = jest.fn().mockReturnValue({ update: updateMock });
        mockServerClientReturn({ from: fromMock });

        const entity: FinancialScannerTransaction = {
            id: TX_ID,
            ownerUserId: USER_A,
            status: "CONFIRMED",
            rawExtraction: { merchant: "PRIMAX ECUADOR" },
            appliedRuleIds: [RULE_ID],
            createdAt: "2026-12-27T10:00:00.000Z",
            updatedAt: "2026-12-27T10:05:00.000Z",
            isDeleted: false,
        };

        const repo = new SupabaseFinancialScannerTransactionRepository();
        const updated = await repo.update(entity);

        expect(updateMock).toHaveBeenCalledTimes(1);
        const sentRow = updateMock.mock.calls[0][0] as Record<string, unknown>;
        expect(sentRow).not.toHaveProperty("raw_extraction");
        expect(sentRow).not.toHaveProperty("applied_rule_ids");
        expect(sentRow.status).toBe("CONFIRMED");
        expect(updated.rawExtraction).toBeNull();
        expect(updated.appliedRuleIds).toEqual([]);
    });

    it("omits raw_extraction and applied_rule_ids in create() when undefined and includes them when defined", async () => {
        const singleMock = jest.fn().mockResolvedValue({
            data: {
                id: TX_ID,
                owner_user_id: USER_A,
                status: "DETECTED",
                created_at: "2026-12-27T10:00:00.000Z",
                updated_at: "2026-12-27T10:00:00.000Z",
            },
            error: null,
        });
        const selectMock = jest.fn().mockReturnValue({ single: singleMock });
        const insertMock = jest.fn().mockReturnValue({ select: selectMock });
        const fromMock = jest.fn().mockReturnValue({ insert: insertMock });
        mockServerClientReturn({ from: fromMock });

        const baseEntity: FinancialScannerTransaction = {
            id: TX_ID,
            ownerUserId: USER_A,
            status: "DETECTED",
            createdAt: "2026-12-27T10:00:00.000Z",
            updatedAt: "2026-12-27T10:00:00.000Z",
            isDeleted: false,
        };

        const repo = new SupabaseFinancialScannerTransactionRepository();
        await repo.create(baseEntity);

        const omittedRow = insertMock.mock.calls[0][0] as Record<string, unknown>;
        expect(omittedRow).not.toHaveProperty("raw_extraction");
        expect(omittedRow).not.toHaveProperty("applied_rule_ids");

        await repo.create({
            ...baseEntity,
            rawExtraction: { merchant: "PRIMAX" },
            appliedRuleIds: [RULE_ID],
        });

        const includedRow = insertMock.mock.calls[1][0] as Record<string, unknown>;
        expect(includedRow.raw_extraction).toEqual({ merchant: "PRIMAX" });
        expect(includedRow.applied_rule_ids).toEqual([RULE_ID]);
    });
});

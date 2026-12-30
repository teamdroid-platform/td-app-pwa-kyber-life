import { FinancialLearningService } from "@/application/services/financial-learning-service";
import { InMemoryFinancialLearningRuleRepository } from "@/infrastructure/repositories/financial-learning-in-memory";
import type { IFinancialLearningWebhookClient } from "@/infrastructure/n8n/financial-learning-client";
import type { FinancialScannerTransaction, FinancialTransaction } from "@/domain/entities/financial";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import type { BankAccount, BankCard, BankInstitution } from "@/domain/entities/bank";
import type { AiExtraction } from "@/lib/validators/ai-capture-schemas";

const USER_A = "11111111-1111-4111-a111-111111111111";
const USER_B = "22222222-2222-4222-a222-222222222222";
const RULE_A = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const RULE_B = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const RULE_GLOBAL = "99999999-9999-4999-a999-999999999999";
const CARD_ID = "cccccccc-cccc-4ccc-accc-cccccccccccc";
const ACCOUNT_ID = "ffffffff-ffff-4fff-afff-ffffffffffff";
const BANK_ID = "dddddddd-dddd-4ddd-addd-dddddddddddd";
const CAT_ID = "eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee";
const INST_ID = "77777777-7777-4777-a777-777777777777";

function makeRule(overrides: Partial<FinancialLearningRule> = {}): FinancialLearningRule {
    return {
        id: RULE_A,
        scope: "PERSONAL",
        ownerUserId: USER_A,
        ruleType: "MERCHANT_ALIAS",
        patternKey: "primax",
        matchCriteria: {},
        resolutionPayload: {},
        status: "ACTIVE",
        confidenceScore: 1,
        confirmationCount: 1,
        hitCount: 0,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 1,
        createdAt: "2026-12-27T00:00:00.000Z",
        updatedAt: "2026-12-27T00:00:00.000Z",
        ...overrides,
    };
}

function makeBank(overrides: Partial<BankInstitution> = {}): BankInstitution {
    return {
        id: BANK_ID,
        ownerUserId: USER_A,
        name: "Banco Pichincha",
        kind: "BANK",
        isUnconfirmed: false,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        isDeleted: false,
        ...overrides,
    };
}

function makeCard(overrides: Partial<BankCard> = {}): BankCard {
    return {
        id: CARD_ID,
        ownerUserId: USER_A,
        institutionId: BANK_ID,
        accountId: null,
        cardType: "CREDIT",
        lastFour: "9563",
        currency: "USD",
        status: "ACTIVE",
        isUnconfirmed: false,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        isDeleted: false,
        ...overrides,
    };
}

function makeAccount(overrides: Partial<BankAccount> = {}): BankAccount {
    return {
        id: ACCOUNT_ID,
        ownerUserId: USER_A,
        institutionId: BANK_ID,
        accountType: "SAVINGS",
        lastFour: "4411",
        currency: "USD",
        status: "ACTIVE",
        isUnconfirmed: false,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        isDeleted: false,
        ...overrides,
    };
}

function makeScannerTx(overrides: Partial<FinancialScannerTransaction> = {}): FinancialScannerTransaction {
    return {
        id: "scan-1",
        ownerUserId: USER_A,
        originId: "gmail-msg-1",
        merchant: "Primax",
        type: "EXPENSE",
        category: "Combustible",
        description: "COMPRA EN COMERCIO",
        accounts: [{ type: "origen", account: "****4411" }],
        originStats: { from: "notificaciones@pichincha.com" },
        rawExtraction: { merchant: "PRIMAX ECUADOR", type: "expense", category: "Otros" },
        appliedRuleIds: [RULE_A],
        status: "DETECTED",
        createdAt: "2026-12-27T00:00:00.000Z",
        updatedAt: "2026-12-27T00:00:00.000Z",
        isDeleted: false,
        ...overrides,
    };
}

function makeConfirmedTx(overrides: Partial<FinancialTransaction> = {}): FinancialTransaction {
    return {
        id: "tx-1",
        ownerUserId: USER_A,
        type: "EXPENSE",
        status: "CONFIRMED",
        amount: 30,
        currency: "USD",
        merchant: "Primax",
        categoryId: CAT_ID,
        description: "Compra de combustible",
        possibleDuplicate: false,
        date: "2026-12-27T12:00:00.000Z",
        createdAt: "2026-12-27T12:00:00.000Z",
        updatedAt: "2026-12-27T12:00:00.000Z",
        isDeleted: false,
        ...overrides,
    };
}

describe("FinancialLearningService", () => {
    const makeWebhook = (): jest.Mocked<IFinancialLearningWebhookClient> => ({
        ingest: jest.fn().mockResolvedValue({ sent: true, skipped: false }),
        undo: jest.fn().mockResolvedValue({
            success: true,
            mode: "rule",
            affectedRuleIds: [RULE_A],
            rulesUpdated: 1,
            detectedRecalculated: 2,
        }),
        rehabilitate: jest.fn().mockResolvedValue({
            success: true,
            rule: { id: RULE_A, status: "ACTIVE" },
        }),
    });

    it("getPersonalRules delega en findPersonalByOwnerId", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository([
            makeRule({ id: RULE_A, ownerUserId: USER_A }),
            makeRule({ id: RULE_B, ownerUserId: USER_B }),
            makeRule({ id: RULE_GLOBAL, scope: "GLOBAL", ownerUserId: null }),
        ]);
        const service = new FinancialLearningService(ruleRepo, webhook);

        const rules = await service.getPersonalRules(USER_A);
        expect(rules.map((r) => r.id)).toEqual([RULE_A]);
    });

    it("construye payload de financial-scanner con raw_extraction, applied_rule_ids, type en minúsculas y source de tarjeta enriquecido", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository();
        const card = makeCard();
        const bank = makeBank();

        const service = new FinancialLearningService(ruleRepo, webhook, {
            bankCardRepo: { findById: jest.fn().mockResolvedValue(card) },
            bankAccountRepo: { findById: jest.fn().mockResolvedValue(null) },
            bankInstitutionRepo: { findById: jest.fn().mockResolvedValue(bank) },
            categoryRepo: { findById: jest.fn().mockResolvedValue({ id: CAT_ID, name: "Combustible" }) },
            institutionRepo: { findById: jest.fn().mockResolvedValue(null) },
        });

        await service.sendScannerConfirmationFeedback({
            userId: USER_A,
            scannerTx: makeScannerTx(),
            confirmedTx: makeConfirmedTx({
                bankCardId: CARD_ID,
                bankInstitutionId: BANK_ID,
            }),
        });

        expect(webhook.ingest).toHaveBeenCalledWith({
            userId: USER_A,
            sourceWorkflow: "financial-scanner",
            sourceTransactionRef: "gmail-msg-1",
            detected: {
                merchant: "Primax",
                type: "expense",
                category: "Combustible",
                description: "COMPRA EN COMERCIO",
                accounts: [{ type: "origen", account: "****4411" }],
                origin_stats: { from: "notificaciones@pichincha.com" },
                raw_extraction: { merchant: "PRIMAX ECUADOR", type: "expense", category: "Otros" },
                applied_rule_ids: [RULE_A],
            },
            confirmed: {
                merchant: "Primax",
                institutionId: null,
                type: "expense",
                category: "Combustible",
                description: "Compra de combustible",
                source: {
                    kind: "card",
                    cardId: CARD_ID,
                    accountId: null,
                    bankInstitutionId: BANK_ID,
                    bankName: "Banco Pichincha",
                    cardType: "credit",
                    lastFour: "9563",
                },
            },
        });
    });

    it("enriquece source como account cuando solo bankSourceAccountId está definido y usa scannerTx.id si falta originId", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository();
        const account = makeAccount();
        const bank = makeBank({ name: "Produbanco" });

        const service = new FinancialLearningService(ruleRepo, webhook, {
            bankCardRepo: { findById: jest.fn().mockResolvedValue(null) },
            bankAccountRepo: { findById: jest.fn().mockResolvedValue(account) },
            bankInstitutionRepo: { findById: jest.fn().mockResolvedValue(bank) },
            categoryRepo: { findById: jest.fn().mockResolvedValue({ id: CAT_ID, name: "Servicios" }) },
            institutionRepo: { findById: jest.fn().mockResolvedValue({ id: INST_ID, name: "CNT" }) },
        });

        await service.sendScannerConfirmationFeedback({
            userId: USER_A,
            scannerTx: makeScannerTx({ originId: null, id: "scan-fallback" }),
            confirmedTx: makeConfirmedTx({
                type: "TRANSFER",
                merchant: null,
                institutionId: INST_ID,
                bankCardId: null,
                bankSourceAccountId: ACCOUNT_ID,
                bankInstitutionId: BANK_ID,
            }),
            submittedCategoryName: "Telecomunicaciones",
        });

        expect(webhook.ingest).toHaveBeenCalledWith(
            expect.objectContaining({
                sourceWorkflow: "financial-scanner",
                sourceTransactionRef: "scan-fallback",
                confirmed: {
                    merchant: "CNT",
                    institutionId: INST_ID,
                    type: "transfer",
                    category: "Telecomunicaciones",
                    description: "Compra de combustible",
                    source: {
                        kind: "account",
                        cardId: null,
                        accountId: ACCOUNT_ID,
                        bankInstitutionId: BANK_ID,
                        bankName: "Produbanco",
                        cardType: null,
                        lastFour: "4411",
                    },
                },
            }),
        );
    });

    it("tolera errores de catálogos sin bloquear ingest y evita filtrar source ajeno", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository();
        const serviceWithErrors = new FinancialLearningService(ruleRepo, webhook, {
            bankCardRepo: { findById: jest.fn().mockRejectedValue(new Error("db timeout")) },
            bankInstitutionRepo: { findById: jest.fn().mockRejectedValue(new Error("db timeout")) },
            categoryRepo: { findById: jest.fn().mockRejectedValue(new Error("db timeout")) },
        });

        await serviceWithErrors.sendScannerConfirmationFeedback({
            userId: USER_A,
            scannerTx: makeScannerTx(),
            confirmedTx: makeConfirmedTx({
                bankCardId: CARD_ID,
                bankInstitutionId: BANK_ID,
                paidWithCredit: true,
            }),
        });

        expect(webhook.ingest).toHaveBeenLastCalledWith(
            expect.objectContaining({
                confirmed: expect.objectContaining({
                    category: null,
                    source: {
                        kind: "card",
                        cardId: CARD_ID,
                        accountId: null,
                        bankInstitutionId: BANK_ID,
                        bankName: null,
                        cardType: "credit",
                        lastFour: null,
                    },
                }),
            }),
        );

        const serviceWithForeignEntities = new FinancialLearningService(ruleRepo, webhook, {
            bankCardRepo: { findById: jest.fn().mockResolvedValue(makeCard({ ownerUserId: USER_B })) },
            bankAccountRepo: { findById: jest.fn().mockResolvedValue(makeAccount({ ownerUserId: USER_B })) },
            bankInstitutionRepo: { findById: jest.fn().mockResolvedValue(makeBank({ ownerUserId: USER_B })) },
        });

        await serviceWithForeignEntities.sendScannerConfirmationFeedback({
            userId: USER_A,
            scannerTx: makeScannerTx(),
            confirmedTx: makeConfirmedTx({ bankCardId: CARD_ID }),
        });

        expect(webhook.ingest).toHaveBeenLastCalledWith(
            expect.objectContaining({
                confirmed: expect.objectContaining({
                    source: null,
                }),
            }),
        );

        await serviceWithForeignEntities.sendScannerConfirmationFeedback({
            userId: USER_A,
            scannerTx: makeScannerTx(),
            confirmedTx: makeConfirmedTx({ bankSourceAccountId: ACCOUNT_ID }),
        });

        expect(webhook.ingest).toHaveBeenLastCalledWith(
            expect.objectContaining({
                confirmed: expect.objectContaining({
                    source: null,
                }),
            }),
        );
    });

    it("construye payload de financial-extractor preservando learning_trace", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository();
        const service = new FinancialLearningService(ruleRepo, webhook);

        const extraction: AiExtraction = {
            type: "expense",
            title: "Café",
            amount: 5,
            currency: "USD",
            merchant_name: "Sweet & Coffee",
            institution_id: null,
            institution_name: "Sweet & Coffee",
            category_id: null,
            category_name: "Alimentación",
            account_id: null,
            account_name: null,
            account_number: null,
            is_credit_card: false,
            date: null,
            tags: null,
            notes: null,
            source: null,
            destination: null,
            learning_trace: {
                raw_extraction: { merchant_name: "sweet and coffee", type: "expense" },
                applied_rule_ids: [RULE_A],
            },
        };

        const confirmedTx = makeConfirmedTx({
            id: "tx-ai-1",
            status: "MANUAL",
            amount: 5,
            merchant: "Sweet & Coffee",
            description: "Desayuno café",
            categoryId: null,
        });

        await service.sendAiCaptureFeedback({
            userId: USER_A,
            extraction,
            confirmedTx,
            submittedCategoryName: "Alimentación",
        });

        expect(webhook.ingest).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: USER_A,
                sourceWorkflow: "financial-extractor",
                sourceTransactionRef: "tx-ai-1",
                detected: expect.objectContaining({
                    learning_trace: {
                        raw_extraction: { merchant_name: "sweet and coffee", type: "expense" },
                        applied_rule_ids: [RULE_A],
                    },
                }),
                confirmed: expect.objectContaining({
                    merchant: "Sweet & Coffee",
                    type: "expense",
                    category: "Alimentación",
                    description: "Desayuno café",
                }),
            }),
        );
    });

    it("rechaza undoRule y rehabilitateRule si la regla no pertenece al usuario como PERSONAL", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository([
            makeRule({ id: RULE_B, ownerUserId: USER_B }),
            makeRule({ id: RULE_GLOBAL, scope: "GLOBAL", ownerUserId: null }),
        ]);
        const service = new FinancialLearningService(ruleRepo, webhook);

        await expect(service.undoRule(USER_A, RULE_B, "suppress")).rejects.toThrow(/no encontrada|autorizada/i);
        await expect(service.rehabilitateRule(USER_A, RULE_B)).rejects.toThrow(/no encontrada|autorizada/i);
        await expect(service.undoRule(USER_A, RULE_GLOBAL, "revert_previous")).rejects.toThrow(
            /no encontrada|autorizada/i,
        );
        await expect(service.rehabilitateRule(USER_A, RULE_GLOBAL)).rejects.toThrow(
            /no encontrada|autorizada/i,
        );
        expect(webhook.undo).not.toHaveBeenCalled();
        expect(webhook.rehabilitate).not.toHaveBeenCalled();
    });

    it("undoRule y rehabilitateRule reenvían triggeredByUserId cuando la regla pertenece al usuario", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository([
            makeRule({ id: RULE_A, ownerUserId: USER_A }),
        ]);
        const service = new FinancialLearningService(ruleRepo, webhook);

        const undoRes = await service.undoRule(USER_A, RULE_A, "revert_previous");
        expect(undoRes.success).toBe(true);
        expect(webhook.undo).toHaveBeenCalledWith({
            mode: "rule",
            ruleId: RULE_A,
            action: "revert_previous",
            triggeredByUserId: USER_A,
        });

        const rehabRes = await service.rehabilitateRule(USER_A, RULE_A);
        expect(rehabRes.success).toBe(true);
        expect(webhook.rehabilitate).toHaveBeenCalledWith({
            ruleId: RULE_A,
            triggeredByUserId: USER_A,
        });
    });

    it("undoSince reenvía mode since con scope PERSONAL y triggeredByUserId", async () => {
        const webhook = makeWebhook();
        webhook.undo.mockResolvedValueOnce({
            success: true,
            mode: "since",
            affectedRuleIds: [RULE_A],
            rulesUpdated: 1,
            detectedRecalculated: 3,
        });
        const ruleRepo = new InMemoryFinancialLearningRuleRepository();
        const service = new FinancialLearningService(ruleRepo, webhook);

        const sinceIso = "2026-12-27T00:00:00.000Z";
        const result = await service.undoSince(USER_A, sinceIso, true);

        expect(result.mode).toBe("since");
        expect(webhook.undo).toHaveBeenCalledWith({
            mode: "since",
            since: sinceIso,
            userId: USER_A,
            scope: "PERSONAL",
            suppressCreated: true,
            triggeredByUserId: USER_A,
        });
    });
});

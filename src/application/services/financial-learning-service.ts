import type { UUID } from "@/domain/core";
import type { FinancialScannerTransaction, FinancialTransaction } from "@/domain/entities/financial";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import type { IFinancialLearningRuleRepository } from "@/domain/repositories/financial-learning";
import type { BankAccount, BankCard, BankInstitution } from "@/domain/entities/bank";
import type { AiExtraction } from "@/lib/validators/ai-capture-schemas";
import type {
    IFinancialLearningWebhookClient,
    LearningConfirmedPayload,
    LearningConfirmedSource,
    LearningRehabilitateResponse,
    LearningUndoResponse,
} from "@/infrastructure/n8n/financial-learning-client";

export interface LearningCatalogLookups {
    bankCardRepo?: { findById(id: UUID): Promise<BankCard | null> };
    bankAccountRepo?: { findById(id: UUID): Promise<BankAccount | null> };
    bankInstitutionRepo?: { findById(id: UUID): Promise<BankInstitution | null> };
    categoryRepo?: { findById(id: UUID): Promise<{ id?: UUID; name: string } | null> };
    institutionRepo?: { findById(id: UUID): Promise<{ id?: UUID; name: string } | null> };
}

export interface ScannerFeedbackInput {
    userId: UUID;
    scannerTx: FinancialScannerTransaction;
    confirmedTx: FinancialTransaction;
    submittedCategoryName?: string | null;
    submittedInstitutionName?: string | null;
}

export interface AiCaptureFeedbackInput {
    userId: UUID;
    extraction: AiExtraction | Record<string, unknown>;
    confirmedTx: FinancialTransaction;
    submittedCategoryName?: string | null;
    submittedInstitutionName?: string | null;
}

function normalizeLower(value: string | null | undefined): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed.toLowerCase() : null;
}

function toCardType(value: string | null | undefined): "credit" | "debit" | null {
    const lower = normalizeLower(value);
    if (lower === "credit" || lower === "debit") return lower;
    return null;
}

function matchesOwner(entityOwnerId: UUID | null | undefined, expectedOwnerId: UUID): boolean {
    if (entityOwnerId === undefined || entityOwnerId === null) return true;
    return entityOwnerId === expectedOwnerId;
}

/**
 * Coordinates continuous-learning reads (scoped strictly to PERSONAL rules),
 * fail-open ingest feedback dispatch, and ownership-verified undo/rehabilitate calls.
 */
export class FinancialLearningService {
    constructor(
        private readonly ruleRepo: IFinancialLearningRuleRepository,
        private readonly webhookClient: IFinancialLearningWebhookClient,
        private readonly lookups: LearningCatalogLookups = {},
    ) {}

    async getPersonalRules(userId: UUID): Promise<FinancialLearningRule[]> {
        return this.ruleRepo.findPersonalByOwnerId(userId);
    }

    async sendScannerConfirmationFeedback(input: ScannerFeedbackInput): Promise<void> {
        const { userId, scannerTx, confirmedTx, submittedCategoryName, submittedInstitutionName } = input;
        const confirmed = await this.buildConfirmedPayload(
            confirmedTx,
            submittedCategoryName,
            submittedInstitutionName,
        );

        await this.webhookClient.ingest({
            userId,
            sourceWorkflow: "financial-scanner",
            sourceTransactionRef: scannerTx.originId || scannerTx.id,
            detected: {
                merchant: scannerTx.merchant ?? null,
                type: normalizeLower(scannerTx.type),
                category: scannerTx.category ?? null,
                description: scannerTx.description ?? null,
                accounts: scannerTx.accounts ?? [],
                origin_stats: scannerTx.originStats ?? null,
                raw_extraction: scannerTx.rawExtraction ?? null,
                applied_rule_ids: scannerTx.appliedRuleIds ?? [],
            },
            confirmed,
        });
    }

    async sendAiCaptureFeedback(input: AiCaptureFeedbackInput): Promise<void> {
        const { userId, extraction, confirmedTx, submittedCategoryName, submittedInstitutionName } = input;
        const confirmed = await this.buildConfirmedPayload(
            confirmedTx,
            submittedCategoryName,
            submittedInstitutionName,
        );

        await this.webhookClient.ingest({
            userId,
            sourceWorkflow: "financial-extractor",
            sourceTransactionRef: confirmedTx.id,
            detected: { ...(extraction as Record<string, unknown>) },
            confirmed,
        });
    }

    async undoRule(
        userId: UUID,
        ruleId: UUID,
        action: "suppress" | "revert_previous",
    ): Promise<LearningUndoResponse> {
        const existing = await this.ruleRepo.findPersonalById(ruleId, userId);
        if (!existing) {
            throw new Error("Regla de aprendizaje no encontrada o no autorizada.");
        }

        return this.webhookClient.undo({
            mode: "rule",
            ruleId,
            action,
            triggeredByUserId: userId,
        });
    }

    async undoSince(
        userId: UUID,
        sinceIso: string,
        suppressCreated: boolean,
    ): Promise<LearningUndoResponse> {
        return this.webhookClient.undo({
            mode: "since",
            since: sinceIso,
            userId,
            scope: "PERSONAL",
            suppressCreated,
            triggeredByUserId: userId,
        });
    }

    async rehabilitateRule(
        userId: UUID,
        ruleId: UUID,
    ): Promise<LearningRehabilitateResponse> {
        const existing = await this.ruleRepo.findPersonalById(ruleId, userId);
        if (!existing) {
            throw new Error("Regla de aprendizaje no encontrada o no autorizada.");
        }

        return this.webhookClient.rehabilitate({
            ruleId,
            triggeredByUserId: userId,
        });
    }

    private async buildConfirmedPayload(
        confirmedTx: FinancialTransaction,
        submittedCategoryName?: string | null,
        submittedInstitutionName?: string | null,
    ): Promise<LearningConfirmedPayload> {
        const submittedMerchant = confirmedTx.merchant?.trim() || submittedInstitutionName?.trim();
        const [resolvedCategory, resolvedMerchant, source] = await Promise.all([
            submittedCategoryName?.trim()
                ? Promise.resolve(submittedCategoryName.trim())
                : this.resolveCategoryName(confirmedTx.categoryId),
            submittedMerchant
                ? Promise.resolve(submittedMerchant)
                : this.resolveInstitutionName(confirmedTx.institutionId),
            this.resolveConfirmedSource(confirmedTx),
        ]);

        return {
            merchant: resolvedMerchant,
            institutionId: confirmedTx.institutionId ?? null,
            type: confirmedTx.type.toLowerCase(),
            category: resolvedCategory,
            description: confirmedTx.description,
            source,
        };
    }

    private async resolveCategoryName(categoryId?: UUID | null): Promise<string | null> {
        if (!categoryId || !this.lookups.categoryRepo) return null;
        try {
            const category = await this.lookups.categoryRepo.findById(categoryId);
            return category?.name ?? null;
        } catch {
            return null;
        }
    }

    private async resolveInstitutionName(institutionId?: UUID | null): Promise<string | null> {
        if (!institutionId || !this.lookups.institutionRepo) return null;
        try {
            const institution = await this.lookups.institutionRepo.findById(institutionId);
            return institution?.name ?? null;
        } catch {
            return null;
        }
    }

    private async resolveBankName(
        bankInstitutionId: UUID | null | undefined,
        ownerUserId: UUID,
    ): Promise<string | null> {
        if (!bankInstitutionId || !this.lookups.bankInstitutionRepo) return null;
        try {
            const bank = await this.lookups.bankInstitutionRepo.findById(bankInstitutionId);
            if (!bank || !matchesOwner(bank.ownerUserId, ownerUserId)) return null;
            return bank.name ?? null;
        } catch {
            return null;
        }
    }

    private async resolveConfirmedSource(
        tx: FinancialTransaction,
    ): Promise<LearningConfirmedSource | null> {
        if (tx.bankCardId) {
            const card = this.lookups.bankCardRepo
                ? await this.lookups.bankCardRepo.findById(tx.bankCardId).catch(() => null)
                : null;
            if (card && !matchesOwner(card.ownerUserId, tx.ownerUserId)) {
                return null;
            }
            const bankInstitutionId = card?.institutionId ?? tx.bankInstitutionId ?? null;
            const bankName =
                card?.institutionName ?? (await this.resolveBankName(bankInstitutionId, tx.ownerUserId));
            return {
                kind: "card",
                cardId: tx.bankCardId,
                accountId: card?.accountId ?? tx.bankSourceAccountId ?? null,
                bankInstitutionId,
                bankName,
                cardType: toCardType(card?.cardType) ?? (tx.paidWithCredit ? "credit" : null),
                lastFour: card?.lastFour ?? null,
            };
        }

        if (tx.bankSourceAccountId) {
            const account = this.lookups.bankAccountRepo
                ? await this.lookups.bankAccountRepo.findById(tx.bankSourceAccountId).catch(() => null)
                : null;
            if (account && !matchesOwner(account.ownerUserId, tx.ownerUserId)) {
                return null;
            }
            const bankInstitutionId = account?.institutionId ?? tx.bankInstitutionId ?? null;
            const bankName =
                account?.institutionName ?? (await this.resolveBankName(bankInstitutionId, tx.ownerUserId));
            return {
                kind: "account",
                cardId: null,
                accountId: tx.bankSourceAccountId,
                bankInstitutionId,
                bankName,
                cardType: null,
                lastFour: account?.lastFour ?? null,
            };
        }

        return null;
    }
}

import type { ISODate, UUID } from "../core";

export type LearningRuleScope = "PERSONAL" | "GLOBAL";
export type LearningRuleType = "MERCHANT_ALIAS" | "ACCOUNT_MAPPING";
export type LearningRuleStatus = "ACTIVE" | "SUPPRESSED" | "DISABLED" | "PENDING_CONFIRMATION";

export interface MerchantAliasResolutionPayload {
    canonical_merchant_name?: string | null;
    default_category_name?: string | null;
    forced_tx_type?: string | null;
    default_title?: string | null;
}

export interface AccountMappingResolutionPayload {
    target_kind?: "card" | "account" | null;
    card_id?: string | null;
    account_id?: string | null;
    bank_institution_id?: string | null;
    bank_name?: string | null;
    card_type?: string | null;
    last_four?: string | null;
    canonical_account_display?: string | null;
}

export type LearningResolutionPayload =
    | MerchantAliasResolutionPayload
    | AccountMappingResolutionPayload;

export interface FinancialLearningRule {
    id: UUID;
    scope: LearningRuleScope;
    ownerUserId: UUID | null;
    ruleType: LearningRuleType;
    patternKey: string;
    matchCriteria: Record<string, unknown>;
    resolutionPayload: LearningResolutionPayload;
    status: LearningRuleStatus;
    confidenceScore: number;
    confirmationCount: number;
    hitCount: number;
    contradictionCount: number;
    promotedFromConsensus: boolean;
    version: number;
    createdAt: ISODate;
    updatedAt: ISODate;
}

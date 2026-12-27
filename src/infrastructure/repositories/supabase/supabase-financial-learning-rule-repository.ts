import type { UUID } from "@/domain/core";
import type {
    FinancialLearningRule,
    LearningResolutionPayload,
    LearningRuleScope,
    LearningRuleStatus,
    LearningRuleType,
} from "@/domain/entities/financial-learning";
import type { IFinancialLearningRuleRepository } from "@/domain/repositories/financial-learning";
import { createServiceRoleClient } from "@/infrastructure/supabase/service-role";

interface FinancialLearningRuleRow {
    id: string;
    scope: string;
    owner_user_id: string | null;
    rule_type: string;
    pattern_key: string;
    match_criteria: Record<string, unknown> | null;
    resolution_payload: LearningResolutionPayload | null;
    status: string;
    confidence_score: number | string | null;
    confirmation_count: number | null;
    hit_count: number | null;
    contradiction_count: number | null;
    promoted_from_consensus: boolean | null;
    version: number | null;
    created_at: string;
    updated_at: string;
}

export class SupabaseFinancialLearningRuleRepository implements IFinancialLearningRuleRepository {
    private readonly tableName = "financial_learning_rules";

    private mapToEntity(row: FinancialLearningRuleRow): FinancialLearningRule {
        return {
            id: row.id,
            scope: row.scope as LearningRuleScope,
            ownerUserId: row.owner_user_id ?? null,
            ruleType: row.rule_type as LearningRuleType,
            patternKey: row.pattern_key,
            matchCriteria:
                row.match_criteria && typeof row.match_criteria === "object" && !Array.isArray(row.match_criteria)
                    ? row.match_criteria
                    : {},
            resolutionPayload: (
                row.resolution_payload &&
                typeof row.resolution_payload === "object" &&
                !Array.isArray(row.resolution_payload)
                    ? row.resolution_payload
                    : {}
            ) as LearningResolutionPayload,
            status: row.status as LearningRuleStatus,
            confidenceScore:
                row.confidence_score !== null && row.confidence_score !== undefined
                    ? Number(row.confidence_score)
                    : 1,
            confirmationCount: row.confirmation_count ?? 0,
            hitCount: row.hit_count ?? 0,
            contradictionCount: row.contradiction_count ?? 0,
            promotedFromConsensus: Boolean(row.promoted_from_consensus),
            version: row.version ?? 1,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        };
    }

    async findPersonalByOwnerId(userId: UUID): Promise<FinancialLearningRule[]> {
        const supabase = createServiceRoleClient();
        const { data, error } = await supabase
            .from(this.tableName)
            .select("*")
            .eq("scope", "PERSONAL")
            .eq("owner_user_id", userId)
            .order("updated_at", { ascending: false });

        if (error) {
            throw error;
        }
        return ((data ?? []) as FinancialLearningRuleRow[]).map((row) => this.mapToEntity(row));
    }

    async findPersonalById(ruleId: UUID, userId: UUID): Promise<FinancialLearningRule | null> {
        const supabase = createServiceRoleClient();
        const { data, error } = await supabase
            .from(this.tableName)
            .select("*")
            .eq("id", ruleId)
            .eq("scope", "PERSONAL")
            .eq("owner_user_id", userId)
            .maybeSingle();

        if (error) {
            throw error;
        }
        if (!data) {
            return null;
        }
        return this.mapToEntity(data as FinancialLearningRuleRow);
    }
}

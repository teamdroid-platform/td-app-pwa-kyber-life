import type { UUID } from "@/domain/core";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import type { IFinancialLearningRuleRepository } from "@/domain/repositories/financial-learning";

export class InMemoryFinancialLearningRuleRepository implements IFinancialLearningRuleRepository {
    private rules: FinancialLearningRule[];

    constructor(initialRules: FinancialLearningRule[] = []) {
        this.rules = initialRules.map((r) => ({ ...r }));
    }

    async findPersonalByOwnerId(userId: UUID): Promise<FinancialLearningRule[]> {
        return this.rules
            .filter((r) => r.scope === "PERSONAL" && r.ownerUserId === userId)
            .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
            .map((r) => ({ ...r }));
    }

    async findPersonalById(ruleId: UUID, userId: UUID): Promise<FinancialLearningRule | null> {
        const found = this.rules.find(
            (r) => r.id === ruleId && r.scope === "PERSONAL" && r.ownerUserId === userId,
        );
        return found ? { ...found } : null;
    }

    /** Test helper to mutate state in memory. */
    upsertForTest(rule: FinancialLearningRule): void {
        const idx = this.rules.findIndex((r) => r.id === rule.id);
        if (idx >= 0) {
            this.rules[idx] = { ...rule };
        } else {
            this.rules.push({ ...rule });
        }
    }
}

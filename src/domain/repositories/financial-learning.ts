import type { UUID } from "../core";
import type { FinancialLearningRule } from "../entities/financial-learning";

export interface IFinancialLearningRuleRepository {
    findPersonalByOwnerId(userId: UUID): Promise<FinancialLearningRule[]>;
    findPersonalById(ruleId: UUID, userId: UUID): Promise<FinancialLearningRule | null>;
}

"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import { financialLearningService } from "@/infrastructure/container";
import type { LearningUndoResponse } from "@/infrastructure/n8n/financial-learning-client";
import { requireUserId } from "@/infrastructure/supabase/auth-user";
import {
    rehabilitateLearningRuleSchema,
    undoLearningRuleSchema,
    undoLearningSinceSchema,
    type RehabilitateLearningRuleInput,
    type UndoLearningRuleInput,
    type UndoLearningSinceInput,
} from "@/lib/validators/financial-learning-schemas";

export type LearningActionResult<T> =
    | { success: true; data: T }
    | { success: false; error: string };

function formatZodError(error: z.ZodError): string {
    return error.issues
        .map((issue: z.ZodIssue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
}

function toFailure<T>(error: unknown, context: string): LearningActionResult<T> {
    if (error instanceof z.ZodError) {
        return { success: false, error: `Validation failed: ${formatZodError(error)}` };
    }
    console.error(`[financial-learning] ${context}:`, error);
    return {
        success: false,
        error: error instanceof Error ? error.message : "Error inesperado",
    };
}

function revalidateLearningPaths(): void {
    revalidatePath("/financial/settings");
    revalidatePath("/financial/scans");
}

export async function getLearningRulesAction(): Promise<
    LearningActionResult<FinancialLearningRule[]>
> {
    try {
        const userId = await requireUserId();
        const rules = await financialLearningService.getPersonalRules(userId);
        return { success: true, data: rules };
    } catch (error) {
        return toFailure(error, "Error fetching learning rules");
    }
}

export async function undoLearningRuleAction(
    input: UndoLearningRuleInput,
): Promise<LearningActionResult<{ result: LearningUndoResponse; rules: FinancialLearningRule[] }>> {
    try {
        const validated = undoLearningRuleSchema.parse(input);
        const userId = await requireUserId();

        const result = await financialLearningService.undoRule(
            userId,
            validated.ruleId,
            validated.action,
        );
        const rules = await financialLearningService.getPersonalRules(userId);
        revalidateLearningPaths();

        return { success: true, data: { result, rules } };
    } catch (error) {
        return toFailure(error, "Error undoing learning rule");
    }
}

export async function undoLearningSinceAction(
    input: UndoLearningSinceInput,
): Promise<LearningActionResult<{ result: LearningUndoResponse; rules: FinancialLearningRule[] }>> {
    try {
        const validated = undoLearningSinceSchema.parse(input);
        const userId = await requireUserId();
        const sinceIso = new Date(validated.since).toISOString();

        const result = await financialLearningService.undoSince(
            userId,
            sinceIso,
            validated.suppressCreated,
        );
        const rules = await financialLearningService.getPersonalRules(userId);
        revalidateLearningPaths();

        return { success: true, data: { result, rules } };
    } catch (error) {
        return toFailure(error, "Error undoing learning rules since date");
    }
}

export async function rehabilitateLearningRuleAction(
    input: RehabilitateLearningRuleInput,
): Promise<LearningActionResult<{ rules: FinancialLearningRule[] }>> {
    try {
        const validated = rehabilitateLearningRuleSchema.parse(input);
        const userId = await requireUserId();

        await financialLearningService.rehabilitateRule(userId, validated.ruleId);
        const rules = await financialLearningService.getPersonalRules(userId);
        revalidateLearningPaths();

        return { success: true, data: { rules } };
    } catch (error) {
        return toFailure(error, "Error rehabilitating learning rule");
    }
}

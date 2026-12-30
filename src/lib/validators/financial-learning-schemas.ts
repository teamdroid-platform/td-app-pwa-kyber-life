import { z } from "zod";

export const undoLearningRuleSchema = z.object({
    ruleId: z.string().uuid("ID de regla inválido"),
    action: z.enum(["suppress", "revert_previous"]).default("suppress"),
});

export type UndoLearningRuleInput = z.input<typeof undoLearningRuleSchema>;

export const undoLearningSinceSchema = z.object({
    since: z
        .string()
        .trim()
        .min(1, "La fecha es requerida")
        .refine((val) => !Number.isNaN(Date.parse(val)), {
            message: "Fecha inválida. Usa formato ISO 8601",
        }),
    suppressCreated: z.boolean().default(true),
});

export type UndoLearningSinceInput = z.input<typeof undoLearningSinceSchema>;

export const rehabilitateLearningRuleSchema = z.object({
    ruleId: z.string().uuid("ID de regla inválido"),
});

export type RehabilitateLearningRuleInput = z.input<typeof rehabilitateLearningRuleSchema>;

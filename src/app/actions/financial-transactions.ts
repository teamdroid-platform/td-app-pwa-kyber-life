"use server";

import { financialLearningService, financialTransactionService } from "@/infrastructure/container";
import { runInBackground } from "@/lib/background-task";
import { requireUserId } from "@/infrastructure/supabase/auth-user";
import { normalizeTransactionSort } from "@/domain/pagination";
import {
    createTransactionSchema,
    searchTransactionsSchema,
    paginatedSearchSchema,
    markDuplicateSchema,
    transactionIdSchema,
    updateTransactionSchema,
    bulkActionSchema,
    bulkCategorizeSchema,
} from "@/lib/validators/financial-schemas";
import { z } from "zod";

async function getAuthUserId(): Promise<string> {
    return requireUserId();
}

function formatZodError(error: z.ZodError): string {
    return error.issues.map((e: z.ZodIssue) => `${e.path.join(".")}: ${e.message}`).join("; ");
}

// ─── Search / List ───────────────────────────────────────────

export async function searchTransactionsAction(params: { query?: string; status?: string; types?: string[] }) {
    try {
        const validated = searchTransactionsSchema.parse(params);
        const userId = await getAuthUserId();
        const result = await financialTransactionService.getTransactionsByUser(userId);

        let filtered = result;
        if (validated.query) {
            const q = validated.query.toLowerCase();
            filtered = filtered.filter(t =>
                (t.merchant ?? "").toLowerCase().includes(q) ||
                (t.notes ?? "").toLowerCase().includes(q)
            );
        }
        if (validated.status) {
            filtered = filtered.filter(t => t.status === validated.status);
        } else {
            filtered = filtered.filter(t => t.status !== 'DELETED' && t.status !== 'ARCHIVED');
        }
        if (validated.types && validated.types.length > 0) {
            filtered = filtered.filter(t => t.type && validated.types!.includes(t.type));
        }

        return { success: true, data: filtered };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error fetching transactions:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function getUniqueTagsAction() {
    try {
        const userId = await getAuthUserId();
        const result = await financialTransactionService.getUniqueTags(userId);
        return { success: true, data: result };
    } catch (error) {
        console.error("Error fetching unique tags:", error);
        return { success: false, error: (error as Error).message };
    }
}

/**
 * Everything the capture flow offers as one-tap answers: the user's existing
 * tags, and their most used descriptions grouped by transaction type.
 *
 * Bundled into a single action deliberately. Each server action is its own HTTP
 * request and resolves the session on its own — so splitting these cost two
 * auth round-trips, and asking for descriptions per type cost one more request
 * on every chip the user tapped. The aggregate itself runs in under a
 * millisecond; the requests were the latency.
 */
export async function getTransactionSuggestionsAction() {
    try {
        const userId = await getAuthUserId();
        const [tags, descriptionsByType] = await Promise.all([
            financialTransactionService.getUniqueTags(userId),
            financialTransactionService.getFrequentDescriptions(userId),
        ]);
        return { success: true, data: { tags, descriptionsByType } };
    } catch (error) {
        console.error("Error fetching transaction suggestions:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Paginated Search ────────────────────────────────────────

export async function searchPaginatedTransactionsAction(params: Record<string, unknown>) {
    try {
        const validated = paginatedSearchSchema.parse(params);
        const userId = await getAuthUserId();

        const { page, pageSize, sortBy, sortDir, ...filters } = validated;
        const result = await financialTransactionService.searchPaginated(
            userId,
            filters,
            { page, pageSize },
            normalizeTransactionSort(sortBy, sortDir),
        );

        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error in paginated search:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function searchAllFilteredTransactionsAction(params: Record<string, unknown>) {
    try {
        const validated = paginatedSearchSchema.parse(params);
        const userId = await getAuthUserId();

        const { page, pageSize, ...filters } = validated;
        const result = await financialTransactionService.searchAllFiltered(
            userId,
            filters,
        );

        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error in searchAllFiltered:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Get By ID ───────────────────────────────────────────────

export async function getTransactionByIdAction(id: string) {
    try {
        const validatedId = transactionIdSchema.parse(id);
        const userId = await getAuthUserId();
        const transaction = await financialTransactionService.getTransactionById(validatedId);

        if (!transaction) {
            return { success: false, error: "Transaction not found" };
        }

        if (transaction.ownerUserId !== userId) {
            return { success: false, error: "Unauthorized access to transaction" };
        }

        return { success: true, data: transaction };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error fetching transaction:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Create ──────────────────────────────────────────────────

export async function createTransactionAction(data: Record<string, unknown>) {
    try {
        const validated = createTransactionSchema.parse(data);
        const userId = await getAuthUserId();

        let description = validated.description?.trim();
        if (!description) {
            const emailSubject = validated.originStats?.emailSubject as string | undefined;
            if (emailSubject?.trim()) {
                description = emailSubject.trim();
            } else {
                description = `${validated.type} - ${validated.categoryName || 'General'}`;
            }
        }

        const result = await financialTransactionService.createTransaction({
            ...validated,
            description,
            ownerUserId: userId,
        });

        const originSource = validated.originStats?.source;
        const rawExtraction = validated.originStats?.extraction;
        if (
            (originSource === "AI_TEXT" || originSource === "AI_VOICE") &&
            typeof rawExtraction === "object" &&
            rawExtraction !== null &&
            !Array.isArray(rawExtraction)
        ) {
            const extractionRecord = rawExtraction as Record<string, unknown>;
            runInBackground(() =>
                financialLearningService.sendAiCaptureFeedback({
                    userId,
                    extraction: extractionRecord,
                    confirmedTx: result,
                    submittedCategoryName: validated.categoryName ?? null,
                    submittedInstitutionName: validated.institutionName ?? null,
                }),
            );
        }

        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error creating transaction:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Audit Trail ─────────────────────────────────────────────

export async function getAuditTrailAction(transactionId: string) {
    try {
        const validatedId = transactionIdSchema.parse(transactionId);
        const userId = await getAuthUserId();

        const tx = await financialTransactionService.getTransactionById(validatedId);
        if (!tx || tx.ownerUserId !== userId) {
            return { success: false, error: "Transaction not found or unauthorized" };
        }

        const auditLogs = await financialTransactionService.getAuditTrail(validatedId);
        return { success: true, data: auditLogs };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error fetching audit trail:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Duplicate Operations ────────────────────────────────────

export async function markAsDuplicateAction(transactionId: string, duplicateOfId: string) {
    try {
        const validated = markDuplicateSchema.parse({ transactionId, duplicateOfId });
        const userId = await getAuthUserId();
        const result = await financialTransactionService.markAsDuplicate(
            validated.transactionId, validated.duplicateOfId, userId
        );
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error marking duplicate:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function resolveDuplicateAction(transactionId: string) {
    try {
        const validatedId = transactionIdSchema.parse(transactionId);
        const userId = await getAuthUserId();
        const result = await financialTransactionService.resolveDuplicate(validatedId, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error resolving duplicate:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Workflow Transitions ────────────────────────────────────

export async function reviewTransactionAction(transactionId: string) {
    try {
        const validatedId = transactionIdSchema.parse(transactionId);
        const userId = await getAuthUserId();
        const result = await financialTransactionService.reviewTransaction(validatedId, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error reviewing transaction:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function rejectTransactionAction(transactionId: string) {
    try {
        const validatedId = transactionIdSchema.parse(transactionId);
        const userId = await getAuthUserId();
        const result = await financialTransactionService.rejectTransaction(validatedId, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error rejecting transaction:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function archiveTransactionAction(transactionId: string) {
    try {
        const validatedId = transactionIdSchema.parse(transactionId);
        const userId = await getAuthUserId();
        const result = await financialTransactionService.archiveTransaction(validatedId, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error archiving transaction:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function softDeleteTransactionAction(transactionId: string) {
    try {
        const validatedId = transactionIdSchema.parse(transactionId);
        const userId = await getAuthUserId();
        const result = await financialTransactionService.softDeleteTransaction(validatedId, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error deleting transaction:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Update ──────────────────────────────────────────────────

export async function updateTransactionAction(id: string, data: Record<string, unknown>) {
    try {
        const validated = updateTransactionSchema.parse({ ...data, id });
        const userId = await getAuthUserId();

        const { id: txId, ...updateData } = validated;
        
        const cleanUpdateData: any = { ...updateData };
        if (cleanUpdateData.description === null) {
            delete cleanUpdateData.description;
        }

        const result = await financialTransactionService.updateTransaction(txId, userId, cleanUpdateData);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error updating transaction:", error);
        return { success: false, error: (error as Error).message };
    }
}

// ─── Bulk Operations ─────────────────────────────────────────

export async function bulkConfirmTransactionsAction(ids: string[]) {
    try {
        const validated = bulkActionSchema.parse({ ids });
        const userId = await getAuthUserId();
        const result = await financialTransactionService.bulkConfirmTransactions(validated.ids, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error bulk confirming transactions:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function bulkRejectTransactionsAction(ids: string[]) {
    try {
        const validated = bulkActionSchema.parse({ ids });
        const userId = await getAuthUserId();
        const result = await financialTransactionService.bulkRejectTransactions(validated.ids, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error bulk rejecting transactions:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function bulkArchiveTransactionsAction(ids: string[]) {
    try {
        const validated = bulkActionSchema.parse({ ids });
        const userId = await getAuthUserId();
        const result = await financialTransactionService.bulkArchiveTransactions(validated.ids, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error bulk archiving transactions:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function bulkDeleteTransactionsAction(ids: string[]) {
    try {
        const validated = bulkActionSchema.parse({ ids });
        const userId = await getAuthUserId();
        const result = await financialTransactionService.bulkDeleteTransactions(validated.ids, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error bulk deleting transactions:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function bulkCategorizeTransactionsAction(ids: string[], categoryId: string) {
    try {
        const validated = bulkCategorizeSchema.parse({ ids, categoryId });
        const userId = await getAuthUserId();
        const result = await financialTransactionService.bulkCategorizeTransactions(validated.ids, validated.categoryId, userId);
        return { success: true, data: result };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validation failed: ${formatZodError(error)}` };
        }
        console.error("Error bulk categorizing transactions:", error);
        return { success: false, error: (error as Error).message };
    }
}

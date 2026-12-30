export type LearningSourceWorkflow = "financial-scanner" | "financial-extractor";

export interface LearningConfirmedSource {
    kind: "card" | "account";
    cardId: string | null;
    accountId: string | null;
    bankInstitutionId: string | null;
    bankName: string | null;
    cardType: "credit" | "debit" | null;
    lastFour: string | null;
}

export interface LearningConfirmedPayload {
    merchant: string | null;
    institutionId?: string | null;
    type: string;
    category: string | null;
    description: string;
    source?: LearningConfirmedSource | null;
}

export interface LearningIngestPayload {
    userId: string;
    sourceWorkflow: LearningSourceWorkflow;
    sourceTransactionRef: string;
    detected: Record<string, unknown>;
    confirmed: LearningConfirmedPayload;
}

export interface LearningIngestResult {
    sent: boolean;
    skipped: boolean;
}

export interface LearningUndoRuleRequest {
    mode: "rule";
    ruleId: string;
    action: "suppress" | "revert_previous";
    triggeredByUserId: string;
}

export interface LearningUndoSinceRequest {
    mode: "since";
    since: string;
    userId: string;
    scope: "PERSONAL";
    suppressCreated: boolean;
    triggeredByUserId: string;
}

export type LearningUndoRequest = LearningUndoRuleRequest | LearningUndoSinceRequest;

export interface LearningUndoResponse {
    success: boolean;
    mode: "rule" | "since";
    affectedRuleIds: string[];
    rulesUpdated: number;
    detectedRecalculated: number;
}

export interface LearningRehabilitateRequest {
    ruleId: string;
    triggeredByUserId: string;
}

export interface LearningRehabilitateResponse {
    success: boolean;
    rule?: Record<string, unknown> | null;
}

export interface IFinancialLearningWebhookClient {
    ingest(payload: LearningIngestPayload): Promise<LearningIngestResult>;
    undo(request: LearningUndoRequest): Promise<LearningUndoResponse>;
    rehabilitate(request: LearningRehabilitateRequest): Promise<LearningRehabilitateResponse>;
}

const INGEST_TIMEOUT_MS = 10_000;
const MUTATION_TIMEOUT_MS = 15_000;

const SERVICE_UNAVAILABLE_MESSAGE =
    "El servicio de aprendizaje no está disponible temporalmente. Tus transacciones y ajustes siguen funcionando con normalidad.";

const NETWORK_ERROR_CODES = new Set([
    "ECONNREFUSED",
    "ENOTFOUND",
    "ECONNRESET",
    "ETIMEDOUT",
    "EHOSTUNREACH",
    "UND_ERR_CONNECT_TIMEOUT",
]);

interface MutationResponseEnvelope {
    success?: unknown;
    message?: unknown;
    error?: unknown;
}

function nonEmptyString(value: unknown): string | null {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function isValidHttpUrl(raw: string): boolean {
    try {
        const parsed = new URL(raw);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

function readErrorMessage(bodyText: string, fallbackStatus: number): string {
    if (fallbackStatus === 502 || fallbackStatus === 503 || fallbackStatus === 504) {
        console.warn(
            `[financial-learning] webhook unavailable (${fallbackStatus}): ${bodyText.slice(0, 200)}`,
        );
        return SERVICE_UNAVAILABLE_MESSAGE;
    }

    try {
        const parsed = JSON.parse(bodyText) as { message?: unknown; error?: unknown };
        const message = nonEmptyString(parsed?.message) ?? nonEmptyString(parsed?.error);
        if (message) {
            if (fallbackStatus === 404 && /webhook.*not registered/i.test(message)) {
                console.warn(`[financial-learning] webhook not registered (404): ${message}`);
                return SERVICE_UNAVAILABLE_MESSAGE;
            }
            return message;
        }
    } catch {
        // Non-JSON error body; fall back to HTTP status message.
    }
    return `El servicio de aprendizaje respondió con error (${fallbackStatus}).`;
}

function describeTransportError(error: unknown): Error {
    const errorName = (error as { name?: unknown } | null)?.name;
    if (errorName === "TimeoutError" || errorName === "AbortError") {
        return new Error("El servicio de aprendizaje tardó demasiado en responder. Intenta de nuevo.");
    }
    const causeCode = (error as { cause?: { code?: string } } | null)?.cause?.code;
    if (
        (typeof causeCode === "string" && NETWORK_ERROR_CODES.has(causeCode)) ||
        (error instanceof Error && error.message === "fetch failed")
    ) {
        return new Error(
            "No se pudo conectar con el servicio de aprendizaje. Tus transacciones y ajustes siguen funcionando con normalidad.",
        );
    }
    if (error instanceof Error) return error;
    return new Error("Error inesperado al comunicarse con el servicio de aprendizaje.");
}

async function postMutation<TResponse extends MutationResponseEnvelope>(
    url: string,
    body: unknown,
    fallbackFailureMessage: string,
): Promise<TResponse> {
    if (!isValidHttpUrl(url)) {
        throw new Error("La URL del servicio de aprendizaje no es válida.");
    }

    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        });
    } catch (error) {
        throw describeTransportError(error);
    }

    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(readErrorMessage(detail, response.status));
    }

    let rawData: unknown;
    try {
        rawData = await response.json();
    } catch {
        throw new Error("El servicio de aprendizaje devolvió una respuesta ilegible.");
    }

    if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
        throw new Error("El servicio de aprendizaje devolvió una respuesta ilegible.");
    }

    const data = rawData as TResponse;

    if (data.success === false) {
        const reported = nonEmptyString(data.message) ?? nonEmptyString(data.error);
        throw new Error(reported ?? fallbackFailureMessage);
    }

    return data;
}

/**
 * HTTP webhook client for the n8n continuous-learning workflows (`ingest`, `undo`, `rehabilitate`).
 * `ingest` is strictly fail-open; `undo` and `rehabilitate` surface readable Spanish errors.
 */
export class FinancialLearningWebhookClient implements IFinancialLearningWebhookClient {
    async ingest(payload: LearningIngestPayload): Promise<LearningIngestResult> {
        const url = process.env.N8N_LEARNING_INGEST_WEBHOOK_URL?.trim();
        if (!url) {
            return { sent: false, skipped: true };
        }
        if (!isValidHttpUrl(url)) {
            console.warn("[financial-learning] invalid N8N_LEARNING_INGEST_WEBHOOK_URL; skipping ingest.");
            return { sent: false, skipped: false };
        }

        try {
            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
            });

            if (!response.ok) {
                const detail = await response.text().catch(() => "");
                console.warn(
                    `[financial-learning] ingest webhook failed (${response.status}): ${detail.slice(0, 200)}`,
                );
                return { sent: false, skipped: false };
            }

            await response.body?.cancel().catch(() => {});
            return { sent: true, skipped: false };
        } catch (error) {
            console.warn("[financial-learning] ingest webhook unreachable:", error);
            return { sent: false, skipped: false };
        }
    }

    async undo(request: LearningUndoRequest): Promise<LearningUndoResponse> {
        const url = process.env.N8N_LEARNING_UNDO_WEBHOOK_URL?.trim();
        if (!url) {
            throw new Error("El servicio de reversión de aprendizajes no está configurado.");
        }

        const data = await postMutation<Partial<LearningUndoResponse> & MutationResponseEnvelope>(
            url,
            request,
            "No se pudo deshacer el aprendizaje.",
        );

        return {
            success: true,
            mode: data.mode ?? request.mode,
            affectedRuleIds: Array.isArray(data.affectedRuleIds) ? data.affectedRuleIds : [],
            rulesUpdated: typeof data.rulesUpdated === "number" ? data.rulesUpdated : 0,
            detectedRecalculated: typeof data.detectedRecalculated === "number" ? data.detectedRecalculated : 0,
        };
    }

    async rehabilitate(request: LearningRehabilitateRequest): Promise<LearningRehabilitateResponse> {
        const url = process.env.N8N_LEARNING_REHABILITATE_WEBHOOK_URL?.trim();
        if (!url) {
            throw new Error("El servicio de rehabilitación de aprendizajes no está configurado.");
        }

        const data = await postMutation<Partial<LearningRehabilitateResponse> & MutationResponseEnvelope>(
            url,
            request,
            "No se pudo rehabilitar el aprendizaje.",
        );

        return {
            success: true,
            rule: data.rule ?? null,
        };
    }
}

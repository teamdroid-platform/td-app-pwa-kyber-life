import {
    FinancialLearningWebhookClient,
    type LearningIngestPayload,
} from "@/infrastructure/n8n/financial-learning-client";
import { runInBackground } from "@/lib/background-task";

const USER_ID = "11111111-1111-4111-a111-111111111111";
const RULE_ID = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";

const sampleIngest: LearningIngestPayload = {
    userId: USER_ID,
    sourceWorkflow: "financial-scanner",
    sourceTransactionRef: "tx-ref-1",
    detected: {
        merchant: "PRIMAX ECUADOR",
        raw_extraction: { merchant: "PRIMAX ECUADOR" },
        applied_rule_ids: [],
    },
    confirmed: {
        merchant: "Primax",
        type: "expense",
        category: "Combustible",
        description: "Compra de combustible",
        source: null,
    },
};

describe("FinancialLearningWebhookClient", () => {
    const originalEnv = process.env;
    const originalFetch = global.fetch;

    beforeEach(() => {
        process.env = { ...originalEnv };
        delete process.env.N8N_LEARNING_INGEST_WEBHOOK_URL;
        delete process.env.N8N_LEARNING_UNDO_WEBHOOK_URL;
        delete process.env.N8N_LEARNING_REHABILITATE_WEBHOOK_URL;
        jest.spyOn(console, "warn").mockImplementation(() => {});
        jest.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        process.env = originalEnv;
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    describe("ingest", () => {
        it("skips silently without calling fetch when N8N_LEARNING_INGEST_WEBHOOK_URL is unset", async () => {
            const fetchMock = jest.fn();
            global.fetch = fetchMock as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const res = await client.ingest(sampleIngest);

            expect(res).toEqual({ sent: false, skipped: true });
            expect(fetchMock).not.toHaveBeenCalled();
            expect(console.warn).not.toHaveBeenCalled();
        });

        it("POSTs JSON payload and returns { sent: true, skipped: false } on 200", async () => {
            process.env.N8N_LEARNING_INGEST_WEBHOOK_URL = "https://n8n.test/webhook/learning/ingest";
            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
            });
            global.fetch = fetchMock as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const res = await client.ingest(sampleIngest);

            expect(res).toEqual({ sent: true, skipped: false });
            expect(fetchMock).toHaveBeenCalledWith(
                "https://n8n.test/webhook/learning/ingest",
                expect.objectContaining({
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(sampleIngest),
                    signal: expect.any(AbortSignal),
                }),
            );
        });

        it("fails open and returns { sent: false, skipped: false } on HTTP 500", async () => {
            process.env.N8N_LEARNING_INGEST_WEBHOOK_URL = "https://n8n.test/webhook/learning/ingest";
            const fetchMock = jest.fn().mockResolvedValue({
                ok: false,
                status: 500,
                statusText: "Internal Server Error",
                text: async () => "boom",
            });
            global.fetch = fetchMock as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const res = await client.ingest(sampleIngest);

            expect(res).toEqual({ sent: false, skipped: false });
            expect(console.warn).toHaveBeenCalled();
        });

        it("fails open and returns { sent: false, skipped: false } when fetch rejects (network/timeout error)", async () => {
            process.env.N8N_LEARNING_INGEST_WEBHOOK_URL = "https://n8n.test/webhook/learning/ingest";
            const fetchMock = jest.fn().mockRejectedValue(new Error("ECONNREFUSED"));
            global.fetch = fetchMock as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const res = await client.ingest(sampleIngest);

            expect(res).toEqual({ sent: false, skipped: false });
            expect(console.warn).toHaveBeenCalled();
        });
    });

    describe("undo", () => {
        it("sends mode: 'rule' payload and returns parsed metrics", async () => {
            process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "https://n8n.test/webhook/learning/undo";
            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    success: true,
                    mode: "rule",
                    affectedRuleIds: [RULE_ID],
                    rulesUpdated: 1,
                    detectedRecalculated: 3,
                }),
            });
            global.fetch = fetchMock as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const request = {
                mode: "rule" as const,
                ruleId: RULE_ID,
                action: "suppress" as const,
                triggeredByUserId: USER_ID,
            };
            const res = await client.undo(request);

            expect(res).toEqual({
                success: true,
                mode: "rule",
                affectedRuleIds: [RULE_ID],
                rulesUpdated: 1,
                detectedRecalculated: 3,
            });
            expect(fetchMock).toHaveBeenCalledWith(
                "https://n8n.test/webhook/learning/undo",
                expect.objectContaining({
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(request),
                    signal: expect.any(AbortSignal),
                }),
            );
        });

        it("sends mode: 'since' payload and returns parsed metrics", async () => {
            process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "https://n8n.test/webhook/learning/undo";
            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    success: true,
                    mode: "since",
                    affectedRuleIds: [RULE_ID],
                    rulesUpdated: 2,
                    detectedRecalculated: 5,
                }),
            });
            global.fetch = fetchMock as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const request = {
                mode: "since" as const,
                since: "2026-12-27T00:00:00.000Z",
                userId: USER_ID,
                scope: "PERSONAL" as const,
                suppressCreated: true,
                triggeredByUserId: USER_ID,
            };
            const res = await client.undo(request);

            expect(res).toEqual({
                success: true,
                mode: "since",
                affectedRuleIds: [RULE_ID],
                rulesUpdated: 2,
                detectedRecalculated: 5,
            });
            expect(fetchMock).toHaveBeenCalledWith(
                "https://n8n.test/webhook/learning/undo",
                expect.objectContaining({
                    method: "POST",
                    body: JSON.stringify(request),
                }),
            );
        });

        it("throws readable Spanish error when N8N_LEARNING_UNDO_WEBHOOK_URL is unset", async () => {
            const client = new FinancialLearningWebhookClient();

            await expect(
                client.undo({
                    mode: "rule",
                    ruleId: RULE_ID,
                    action: "suppress",
                    triggeredByUserId: USER_ID,
                }),
            ).rejects.toThrow(/configurado/i);
        });

        it("throws readable error from JSON message/error on HTTP failure and masks unavailable gateway/inactive webhook errors", async () => {
            process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "https://n8n.test/webhook/learning/undo";
            global.fetch = jest.fn().mockResolvedValueOnce({
                ok: false,
                status: 404,
                text: async () => JSON.stringify({ message: "Regla no encontrada." }),
            }).mockResolvedValueOnce({
                ok: false,
                status: 404,
                text: async () => JSON.stringify({
                    code: 404,
                    message: 'The requested webhook "POST learning/undo" is not registered.',
                }),
            }).mockResolvedValueOnce({
                ok: false,
                status: 400,
                text: async () => JSON.stringify({ error: "Parámetro inválido." }),
            }).mockResolvedValueOnce({
                ok: false,
                status: 502,
                text: async () => "Bad Gateway",
            }).mockResolvedValueOnce({
                ok: false,
                status: 503,
                text: async () => "Service Unavailable",
            }) as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const request = {
                mode: "rule" as const,
                ruleId: RULE_ID,
                action: "revert_previous" as const,
                triggeredByUserId: USER_ID,
            };

            await expect(client.undo(request)).rejects.toThrow("Regla no encontrada.");
            await expect(client.undo(request)).rejects.toThrow(/no está disponible temporalmente/i);
            await expect(client.undo(request)).rejects.toThrow("Parámetro inválido.");
            await expect(client.undo(request)).rejects.toThrow(/no está disponible temporalmente/i);
            await expect(client.undo(request)).rejects.toThrow(/no está disponible temporalmente/i);
        });

        it("translates cross-realm TimeoutError, network errors, and invalid URLs into friendly Spanish messages", async () => {
            process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "https://n8n.test/webhook/learning/undo";
            const timeoutErr = new Error("The operation timed out");
            timeoutErr.name = "TimeoutError";
            const connResetErr = Object.assign(new Error("socket hang up"), {
                cause: { code: "ECONNRESET" },
            });
            global.fetch = jest.fn()
                .mockRejectedValueOnce(timeoutErr)
                .mockRejectedValueOnce(connResetErr) as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const request = {
                mode: "rule" as const,
                ruleId: RULE_ID,
                action: "suppress" as const,
                triggeredByUserId: USER_ID,
            };

            await expect(client.undo(request)).rejects.toThrow(/tardó demasiado/i);
            await expect(client.undo(request)).rejects.toThrow(/no se pudo conectar/i);

            process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "not-a-valid-url";
            await expect(client.undo(request)).rejects.toThrow(/URL del servicio de aprendizaje no es válida/i);
        });

        it("throws readable error when response has { success: false }", async () => {
            process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "https://n8n.test/webhook/learning/undo";
            global.fetch = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    success: false,
                    message: "No hay versión previa para revertir.",
                }),
            }) as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();

            await expect(
                client.undo({
                    mode: "rule",
                    ruleId: RULE_ID,
                    action: "revert_previous",
                    triggeredByUserId: USER_ID,
                }),
            ).rejects.toThrow("No hay versión previa para revertir.");
        });

        it.each<[string, unknown]>([
            ["null", null],
            ["primitive boolean", true],
            ["array", [{ success: false }]],
        ])(
            "throws readable error when HTTP 200 returns non-object JSON (%s)",
            async (_label, body) => {
                process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "https://n8n.test/webhook/learning/undo";
                global.fetch = jest.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    json: async () => body,
                }) as unknown as typeof fetch;

                const client = new FinancialLearningWebhookClient();

                await expect(
                    client.undo({
                        mode: "rule",
                        ruleId: RULE_ID,
                        action: "suppress",
                        triggeredByUserId: USER_ID,
                    }),
                ).rejects.toThrow("El servicio de aprendizaje devolvió una respuesta ilegible.");
            },
        );
    });

    describe("rehabilitate", () => {
        it("sends { ruleId, triggeredByUserId } and returns { success: true, rule }", async () => {
            process.env.N8N_LEARNING_REHABILITATE_WEBHOOK_URL =
                "https://n8n.test/webhook/learning/rehabilitate";
            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    success: true,
                    rule: { id: RULE_ID, status: "ACTIVE" },
                }),
            });
            global.fetch = fetchMock as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const request = { ruleId: RULE_ID, triggeredByUserId: USER_ID };
            const res = await client.rehabilitate(request);

            expect(res).toEqual({
                success: true,
                rule: { id: RULE_ID, status: "ACTIVE" },
            });
            expect(fetchMock).toHaveBeenCalledWith(
                "https://n8n.test/webhook/learning/rehabilitate",
                expect.objectContaining({
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(request),
                    signal: expect.any(AbortSignal),
                }),
            );
        });

        it("throws readable Spanish error when N8N_LEARNING_REHABILITATE_WEBHOOK_URL is unset", async () => {
            const client = new FinancialLearningWebhookClient();

            await expect(
                client.rehabilitate({ ruleId: RULE_ID, triggeredByUserId: USER_ID }),
            ).rejects.toThrow(/configurado/i);
        });

        it("throws readable error on HTTP failure or { success: false }", async () => {
            process.env.N8N_LEARNING_REHABILITATE_WEBHOOK_URL =
                "https://n8n.test/webhook/learning/rehabilitate";
            global.fetch = jest.fn().mockResolvedValueOnce({
                ok: false,
                status: 500,
                text: async () => JSON.stringify({ message: "Fallo en n8n" }),
            }).mockResolvedValueOnce({
                ok: true,
                status: 200,
                json: async () => ({ success: false }),
            }) as unknown as typeof fetch;

            const client = new FinancialLearningWebhookClient();
            const request = { ruleId: RULE_ID, triggeredByUserId: USER_ID };

            await expect(client.rehabilitate(request)).rejects.toThrow("Fallo en n8n");
            await expect(client.rehabilitate(request)).rejects.toThrow(/rehabilitar/i);
        });
    });
});

describe("runInBackground", () => {
    beforeEach(() => {
        jest.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it("executes the task outside a Next.js request scope", async () => {
        let ran = false;
        runInBackground(async () => {
            ran = true;
        });

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(ran).toBe(true);
    });

    it("swallows rejected errors and logs a warning without unhandled rejection", async () => {
        runInBackground(async () => {
            throw new Error("background boom");
        });

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(console.warn).toHaveBeenCalledWith(
            "[background-task] task failed:",
            expect.any(Error),
        );
    });
});

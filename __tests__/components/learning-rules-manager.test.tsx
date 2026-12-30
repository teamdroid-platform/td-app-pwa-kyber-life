import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { LearningRulesManager } from "@/presentation/financial/components/settings/LearningRulesManager";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";

jest.mock("sonner", () => ({
    toast: { success: jest.fn(), error: jest.fn() },
}));

jest.mock("@/app/actions/financial-learning", () => ({
    undoLearningRuleAction: jest.fn(),
    undoLearningSinceAction: jest.fn(),
    rehabilitateLearningRuleAction: jest.fn(),
}));

import { toast } from "sonner";
import {
    undoLearningRuleAction,
    undoLearningSinceAction,
    rehabilitateLearningRuleAction,
} from "@/app/actions/financial-learning";

const RULES: FinancialLearningRule[] = [
    {
        id: "11111111-1111-4111-a111-111111111111",
        scope: "PERSONAL",
        ownerUserId: "u1",
        ruleType: "MERCHANT_ALIAS",
        patternKey: "primax ecuador",
        matchCriteria: { raw_sample: "PRIMAX ECUADOR" },
        resolutionPayload: {
            canonical_merchant_name: "Primax",
            default_category_name: "Combustible",
            forced_tx_type: "expense",
            default_title: "Compra de combustible",
        },
        status: "ACTIVE",
        confidenceScore: 1,
        confirmationCount: 3,
        hitCount: 5,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 2,
        createdAt: "2026-12-26T10:00:00.000Z",
        updatedAt: "2026-12-27T10:00:00.000Z",
    },
    {
        id: "22222222-2222-4222-a222-222222222222",
        scope: "PERSONAL",
        ownerUserId: "u1",
        ruleType: "ACCOUNT_MAPPING",
        patternKey: "acct|bank:pichincha|role:origen|mask:4411",
        matchCriteria: { level: 1, raw_mask: "****4411", bank_hint: "Banco Pichincha" },
        resolutionPayload: {
            target_kind: "card",
            bank_name: "Banco Pichincha",
            card_type: "credit",
            last_four: "9563",
        },
        status: "SUPPRESSED",
        confidenceScore: 1,
        confirmationCount: 1,
        hitCount: 2,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 1,
        createdAt: "2026-12-25T10:00:00.000Z",
        updatedAt: "2026-12-26T10:00:00.000Z",
    },
    {
        id: "33333333-3333-4333-a333-333333333333",
        scope: "PERSONAL",
        ownerUserId: "u1",
        ruleType: "ACCOUNT_MAPPING",
        patternKey: "acct_mask|role:origen|mask:0361",
        matchCriteria: { level: "mask_alias", raw_mask: "0361" },
        resolutionPayload: {
            target_kind: "card",
            bank_name: "Produbanco",
            card_type: "debit",
            last_four: "8361",
        },
        status: "PENDING_CONFIRMATION",
        confidenceScore: 0.5,
        confirmationCount: 1,
        hitCount: 1,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 1,
        createdAt: "2026-12-27T08:00:00.000Z",
        updatedAt: "2026-12-27T09:00:00.000Z",
    },
];

describe("LearningRulesManager", () => {
    const originalResizeObserver = globalThis.ResizeObserver;

    beforeAll(() => {
        if (typeof globalThis.ResizeObserver === "undefined") {
            class ResizeObserverMock {
                observe(): void {}
                unobserve(): void {}
                disconnect(): void {}
            }
            globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
        }
    });

    afterAll(() => {
        globalThis.ResizeObserver = originalResizeObserver;
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("muestra estado vacío amigable cuando no hay reglas aprendidas", () => {
        render(<LearningRulesManager initialRules={[]} />);

        expect(screen.getByText("Aprendizajes del escáner y captura IA")).toBeInTheDocument();
        expect(screen.getByText(/Aún no tienes aprendizajes guardados/i)).toBeInTheDocument();
    });

    it("muestra KPIs correctos, Revertir solo en version > 1 y Rehabilitar en SUPPRESSED", () => {
        render(<LearningRulesManager initialRules={RULES} />);

        const activeCard = screen.getByTestId("kpi-active");
        const pendingCard = screen.getByTestId("kpi-pending");
        const inactiveCard = screen.getByTestId("kpi-inactive");

        expect(within(activeCard).getByText("Reglas activas")).toBeInTheDocument();
        expect(within(activeCard).getByText("1")).toBeInTheDocument();
        expect(within(pendingCard).getByText("En confirmación")).toBeInTheDocument();
        expect(within(pendingCard).getByText("1")).toBeInTheDocument();
        expect(within(inactiveCard).getByText("Suprimidas / Inactivas")).toBeInTheDocument();
        expect(within(inactiveCard).getByText("1")).toBeInTheDocument();

        expect(screen.getByText("Primax")).toBeInTheDocument();
        expect(screen.getAllByRole("button", { name: /Revertir a v/i })).toHaveLength(1);
        expect(screen.getByRole("button", { name: /Revertir a v1/i })).toBeInTheDocument();
        expect(screen.getAllByRole("button", { name: /^Deshacer$/i })).toHaveLength(2);
        expect(screen.getAllByRole("button", { name: /^Rehabilitar$/i })).toHaveLength(1);
    });

    it("filtra por búsqueda, tipo y estado y permite limpiar filtros", () => {
        render(<LearningRulesManager initialRules={RULES} />);

        fireEvent.click(screen.getByRole("button", { name: /^Cuentas y tarjetas$/i }));
        expect(screen.queryByText("Primax")).not.toBeInTheDocument();
        expect(screen.getByText(/Banco Pichincha •••• 9563/)).toBeInTheDocument();
        expect(screen.getByText(/Produbanco •••• 8361/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /^Pendientes$/i }));
        expect(screen.queryByText(/Banco Pichincha •••• 9563/)).not.toBeInTheDocument();
        expect(screen.getByText(/Produbanco •••• 8361/)).toBeInTheDocument();

        const searchInput = screen.getByLabelText("Buscar aprendizajes");
        fireEvent.change(searchInput, { target: { value: "inexistente-xyz" } });
        expect(screen.getByText(/No hay reglas que coincidan/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /Limpiar filtros/i }));
        expect(screen.getByText("Primax")).toBeInTheDocument();
        expect(screen.getByText(/Banco Pichincha •••• 9563/)).toBeInTheDocument();
        expect(screen.getByText(/Produbanco •••• 8361/)).toBeInTheDocument();

        fireEvent.change(searchInput, { target: { value: "credito" } });
        expect(screen.getByText(/Banco Pichincha •••• 9563/)).toBeInTheDocument();
        expect(screen.queryByText("Primax")).not.toBeInTheDocument();
        expect(screen.queryByText(/Produbanco •••• 8361/)).not.toBeInTheDocument();
    });

    it("ejecuta undoLearningRuleAction con suppress al confirmar en AlertDialog y muestra conteos en toast", async () => {
        const updatedRules = RULES.map((r) =>
            r.id === RULES[2].id ? { ...r, status: "SUPPRESSED" as const } : r,
        );
        (undoLearningRuleAction as jest.Mock).mockResolvedValue({
            success: true,
            data: {
                result: {
                    success: true,
                    mode: "rule",
                    affectedRuleIds: [RULES[2].id],
                    rulesUpdated: 1,
                    detectedRecalculated: 4,
                },
                rules: updatedRules,
            },
        });

        render(<LearningRulesManager initialRules={RULES} />);
        const pendingRuleCard = screen.getByText(/Produbanco •••• 8361/).closest("article");
        expect(pendingRuleCard).not.toBeNull();

        fireEvent.click(within(pendingRuleCard as HTMLElement).getByRole("button", { name: /^Deshacer$/i }));
        expect(screen.getByText(/SUPPRESSED/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /Suprimir regla/i }));

        await waitFor(() => {
            expect(undoLearningRuleAction).toHaveBeenCalledWith({
                ruleId: RULES[2].id,
                action: "suppress",
            });
        });

        expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/1 regla.*4 escaneo/i));
        expect(within(screen.getByTestId("kpi-inactive")).getByText("2")).toBeInTheDocument();
    });

    it("ejecuta undoLearningRuleAction con revert_previous al confirmar reversión", async () => {
        const revertedRules = RULES.map((r) =>
            r.id === RULES[0].id ? { ...r, version: 1 } : r,
        );
        (undoLearningRuleAction as jest.Mock).mockResolvedValue({
            success: true,
            data: {
                result: {
                    success: true,
                    mode: "rule",
                    affectedRuleIds: [RULES[0].id],
                    rulesUpdated: 1,
                    detectedRecalculated: 2,
                },
                rules: revertedRules,
            },
        });

        render(<LearningRulesManager initialRules={RULES} />);
        fireEvent.click(screen.getByRole("button", { name: /Revertir a v1/i }));
        fireEvent.click(screen.getByRole("button", { name: /Confirmar reversión/i }));

        await waitFor(() => {
            expect(undoLearningRuleAction).toHaveBeenCalledWith({
                ruleId: RULES[0].id,
                action: "revert_previous",
            });
        });

        expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/1 regla.*2 escaneo/i));
        expect(screen.queryByRole("button", { name: /Revertir a v1/i })).not.toBeInTheDocument();
    });

    it("ejecuta rehabilitateLearningRuleAction en SUPPRESSED y muestra toast.error cuando falla", async () => {
        (rehabilitateLearningRuleAction as jest.Mock).mockResolvedValueOnce({
            success: true,
            data: {
                rules: RULES.map((r) =>
                    r.id === RULES[1].id ? { ...r, status: "ACTIVE" as const } : r,
                ),
            },
        });

        render(<LearningRulesManager initialRules={RULES} />);
        fireEvent.click(screen.getByRole("button", { name: /^Rehabilitar$/i }));

        await waitFor(() => {
            expect(rehabilitateLearningRuleAction).toHaveBeenCalledWith({
                ruleId: RULES[1].id,
            });
        });

        expect(toast.success).toHaveBeenCalled();
        expect(within(screen.getByTestId("kpi-active")).getByText("2")).toBeInTheDocument();

        (undoLearningRuleAction as jest.Mock).mockResolvedValueOnce({
            success: false,
            error: "No se pudo conectar con n8n",
        });

        fireEvent.click(screen.getByRole("button", { name: /Revertir a v1/i }));
        fireEvent.click(screen.getByRole("button", { name: /Confirmar reversión/i }));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith("No se pudo conectar con n8n");
        });
    });

    it("abre modal Deshacer desde fecha, permite preset y envía ISO-8601 con suppressCreated", async () => {
        (undoLearningSinceAction as jest.Mock).mockResolvedValue({
            success: true,
            data: {
                result: {
                    success: true,
                    mode: "since",
                    affectedRuleIds: [RULES[0].id],
                    rulesUpdated: 1,
                    detectedRecalculated: 3,
                },
                rules: RULES,
            },
        });

        render(<LearningRulesManager initialRules={RULES} />);
        fireEvent.click(screen.getByRole("button", { name: /Deshacer desde fecha/i }));

        const checkbox = screen.getByRole("checkbox", {
            name: /Bloquear reglas nuevas creadas en ese periodo/i,
        });
        expect(checkbox).toHaveAttribute("data-state", "checked");

        const input = screen.getByLabelText(/Deshacer cambios desde/i) as HTMLInputElement;
        const beforePresetValue = input.value;

        fireEvent.click(screen.getByRole("button", { name: /Últimos 7 días/i }));
        expect(input.value).not.toBe(beforePresetValue);
        const expectedIso = new Date(input.value).toISOString();

        fireEvent.click(screen.getByRole("button", { name: /Deshacer aprendizajes/i }));

        await waitFor(() => {
            expect(undoLearningSinceAction).toHaveBeenCalledWith({
                since: expectedIso,
                suppressCreated: true,
            });
        });

        expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/1 regla.*3 escaneo/i));
    });

    it("permite desmarcar suppressCreated en modal Deshacer desde fecha y muestra Rehabilitar en DISABLED", async () => {
        const disabledRule: FinancialLearningRule = {
            ...RULES[1],
            id: "44444444-4444-4444-a444-444444444444",
            status: "DISABLED",
            contradictionCount: 2,
        };
        (undoLearningSinceAction as jest.Mock).mockResolvedValue({
            success: true,
            data: {
                result: {
                    success: true,
                    mode: "since",
                    affectedRuleIds: [disabledRule.id],
                    rulesUpdated: 1,
                    detectedRecalculated: 0,
                },
                rules: [disabledRule],
            },
        });

        render(<LearningRulesManager initialRules={[disabledRule]} />);
        expect(screen.getByRole("button", { name: /^Rehabilitar$/i })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Deshacer$/i })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /Deshacer desde fecha/i }));
        fireEvent.click(
            screen.getByRole("checkbox", {
                name: /Bloquear reglas nuevas creadas en ese periodo/i,
            }),
        );
        const input = screen.getByLabelText(/Deshacer cambios desde/i) as HTMLInputElement;
        const expectedIso = new Date(input.value).toISOString();

        fireEvent.click(screen.getByRole("button", { name: /Deshacer aprendizajes/i }));

        await waitFor(() => {
            expect(undoLearningSinceAction).toHaveBeenCalledWith({
                since: expectedIso,
                suppressCreated: false,
            });
        });
    });
});

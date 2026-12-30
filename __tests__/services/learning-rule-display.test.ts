import { formatLearningRule } from "@/presentation/financial/lib/learning-rule-display";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";

function baseRule(overrides: Partial<FinancialLearningRule>): FinancialLearningRule {
    return {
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
        confirmationCount: 2,
        hitCount: 5,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 2,
        createdAt: "2026-12-26T10:00:00.000Z",
        updatedAt: "2026-12-27T10:00:00.000Z",
        ...overrides,
    };
}

describe("formatLearningRule", () => {
    it("formatea MERCHANT_ALIAS con comercio, categoría, tipo y descripción fija", () => {
        const display = formatLearningRule(baseRule({}));

        expect(display.typeLabel).toBe("Comercio");
        expect(display.statusLabel).toBe("Activa");
        expect(display.statusTone).toBe("active");
        expect(display.rawLabel).toBe("PRIMAX ECUADOR");
        expect(display.resolvedTitle).toBe("Primax");
        expect(display.tags).toEqual(
            expect.arrayContaining([
                "Categoría: Combustible",
                "Tipo: Gasto",
                "Descripción fija: «Compra de combustible»",
            ]),
        );
        expect(display.searchableText).toContain("primax");
        expect(display.searchableText).toContain("combustible");
    });

    it("muestra progreso de candidate_title en MERCHANT_ALIAS cuando no hay descripción fija y oculta si title_varied es true", () => {
        const withCandidate = formatLearningRule(
            baseRule({
                matchCriteria: {
                    raw_sample: "SWEET & COFFEE",
                    candidate_title: "Café de trabajo",
                    title_hit_count: 1,
                    title_varied: false,
                },
                resolutionPayload: {
                    canonical_merchant_name: "Sweet & Coffee",
                    default_category_name: "Alimentación",
                    forced_tx_type: "transfer",
                    default_title: null,
                },
            }),
        );

        expect(withCandidate.tags).toEqual(
            expect.arrayContaining([
                "Tipo: Transferencia",
                "Candidata descripción: «Café de trabajo» (1/2)",
            ]),
        );

        const varied = formatLearningRule(
            baseRule({
                matchCriteria: {
                    raw_sample: "SWEET & COFFEE",
                    candidate_title: "Café de trabajo",
                    title_hit_count: 1,
                    title_varied: true,
                },
                resolutionPayload: {
                    canonical_merchant_name: "Sweet & Coffee",
                    default_title: null,
                },
            }),
        );

        expect(varied.tags.some((t) => t.includes("Candidata descripción"))).toBe(false);
    });

    it("incluye nota de bloqueo en MERCHANT_ALIAS cuando está SUPPRESSED", () => {
        const suppressed = formatLearningRule(baseRule({ status: "SUPPRESSED" }));

        expect(suppressed.statusLabel).toBe("Suprimida");
        expect(suppressed.statusTone).toBe("suppressed");
        expect(suppressed.tags).toContain("Bloqueada — no se volverá a aprender");
    });

    it("formatea ACCOUNT_MAPPING Nivel 1 (acct|...) con máscara exacta y destino", () => {
        const l1 = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                patternKey: "acct|bank:pichincha|role:origen|mask:4411",
                matchCriteria: { level: 1, raw_mask: "****4411", bank_hint: "Banco Pichincha" },
                resolutionPayload: {
                    target_kind: "card",
                    bank_name: "Banco Pichincha",
                    card_type: "credit",
                    last_four: "9563",
                    canonical_account_display: "****9563",
                },
            }),
        );

        expect(l1.typeLabel).toBe("Cuenta / Tarjeta");
        expect(l1.rawLabel).toContain("Banco Pichincha");
        expect(l1.rawLabel).toContain("4411");
        expect(l1.resolvedTitle).toContain("Tarjeta Crédito");
        expect(l1.resolvedTitle).toContain("Banco Pichincha");
        expect(l1.resolvedTitle).toContain("9563");
        expect(l1.tags).toContain("Nivel 1 · Máscara exacta");
    });

    it("formatea acct_mask|... como Corrección de dígitos y muestra progreso en PENDING_CONFIRMATION", () => {
        const maskAlias = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                status: "PENDING_CONFIRMATION",
                confirmationCount: 1,
                patternKey: "acct_mask|role:origen|mask:0361",
                matchCriteria: { level: "mask_alias", raw_mask: "0361" },
                resolutionPayload: {
                    target_kind: "card",
                    bank_name: "Produbanco",
                    card_type: "debit",
                    last_four: "8361",
                },
            }),
        );

        expect(maskAlias.statusLabel).toBe("Pendiente");
        expect(maskAlias.statusTone).toBe("pending");
        expect(maskAlias.rawLabel).toBe("Máscara •••• 0361");
        expect(maskAlias.resolvedTitle).toBe("Tarjeta Débito Produbanco •••• 8361");
        expect(maskAlias.tags).toEqual(
            expect.arrayContaining([
                "Corrección de dígitos",
                "1 / 2 confirmaciones para activar",
            ]),
        );
    });

    it("formatea acct_default|... (Nivel 2) y nota de auto-freno cuando está DISABLED por contradicciones", () => {
        const level2Disabled = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                status: "DISABLED",
                contradictionCount: 2,
                patternKey: "acct_default|bank:guayaquil|role:origen",
                matchCriteria: { level: 2, bank_hint: "Banco Guayaquil" },
                resolutionPayload: {
                    target_kind: "account",
                    bank_name: "Banco Guayaquil",
                    last_four: "1200",
                    canonical_account_display: "Ahorros •••• 1200",
                },
            }),
        );

        expect(level2Disabled.statusLabel).toBe("Desactivada");
        expect(level2Disabled.statusTone).toBe("disabled");
        expect(level2Disabled.rawLabel).toBe("Banco Guayaquil (por defecto)");
        expect(level2Disabled.resolvedTitle).toBe("Cuenta Banco Guayaquil •••• 1200");
        expect(level2Disabled.tags).toEqual(
            expect.arrayContaining([
                "Nivel 2 · Preferencia por defecto",
                "Desactivada por auto-freno (2 contradicciones)",
            ]),
        );

        const singleContradiction = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                status: "DISABLED",
                contradictionCount: 1,
                patternKey: "acct_default|bank:guayaquil|role:origen",
                matchCriteria: { level: 2, bank_hint: "Banco Guayaquil" },
                resolutionPayload: {
                    target_kind: "account",
                    canonical_account_display: "Ahorros •••• 1200",
                },
            }),
        );

        expect(singleContradiction.tags).toContain("Desactivada por auto-freno (1 contradicción)");
    });

    it("extrae mask con regex /mask:([^|]+)/ cuando no es el último segmento y normaliza acentos en searchableText", () => {
        const display = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                patternKey: "acct_mask|mask:0361|role:origen",
                matchCriteria: { level: "mask_alias" },
                resolutionPayload: {
                    target_kind: "card",
                    bank_name: "Banco Pichincha",
                    card_type: "credit",
                    last_four: "9563",
                },
            }),
        );

        expect(display.rawLabel).toBe("Máscara •••• 0361");
        expect(display.searchableText).toContain("credito");
        expect(display.searchableText).toContain("correccion de digitos");
    });

    it("normaliza card_type en mayúsculas (CREDIT / DEBIT) al formatear tarjetas", () => {
        const creditDisplay = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                patternKey: "acct|bank:pichincha|role:origen|mask:4411",
                matchCriteria: { level: 1, raw_mask: "4411", bank_hint: "Banco Pichincha" },
                resolutionPayload: {
                    target_kind: "card",
                    bank_name: "Banco Pichincha",
                    card_type: "CREDIT",
                    last_four: "9563",
                },
            }),
        );
        const debitDisplay = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                patternKey: "acct|bank:produbanco|role:origen|mask:0361",
                matchCriteria: { level: 1, raw_mask: "0361", bank_hint: "Produbanco" },
                resolutionPayload: {
                    target_kind: "card",
                    bank_name: "Produbanco",
                    card_type: "DEBIT",
                    last_four: "8361",
                },
            }),
        );

        expect(creditDisplay.resolvedTitle).toBe("Tarjeta Crédito Banco Pichincha •••• 9563");
        expect(debitDisplay.resolvedTitle).toBe("Tarjeta Débito Produbanco •••• 8361");
    });
});

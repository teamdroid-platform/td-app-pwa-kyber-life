import { aiExtractionSchema, extractionFieldsSchema, isEmptyExtraction } from "@/lib/validators/ai-capture-schemas";

describe("ai-capture-schemas", () => {
    it("debe validar y parsear un payload enriquecido con source y destination", () => {
        const raw = {
            success: true,
            data: {
                type: "expense",
                title: "Gasto en Mini Market",
                amount: 50,
                currency: "USD",
                merchant_name: "Mini Market La Carolina",
                institution_id: "0883b21e-2115-4156-a4b0-c37e3c1550b9",
                institution_name: "Mini Market La Carolina",
                source: {
                    kind: "card",
                    card_id: "11111111-1111-4111-a111-111111111111",
                    account_id: "22222222-2222-4222-a222-222222222222",
                    card_type: "debit",
                    bank_institution_id: "33333333-3333-4333-a333-333333333333",
                    bank_name: "Banco del Austro",
                    last_four: "9012",
                },
                destination: null,
                account_id: "11111111-1111-4111-a111-111111111111",
                is_credit_card: false,
            },
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(parsed.institution_name).toBe("Mini Market La Carolina");
        expect(parsed.institution_id).toBe("0883b21e-2115-4156-a4b0-c37e3c1550b9");
        expect(parsed.source).toBeDefined();
        expect(parsed.source?.card_id).toBe("11111111-1111-4111-a111-111111111111");
        expect(parsed.source?.card_type).toBe("debit");
        expect(parsed.source?.bank_name).toBe("Banco del Austro");
    });

    it("debe ser tolerante si source viene malformado o con valores inválidos", () => {
        const raw = {
            data: {
                type: "expense",
                amount: 20,
                source: "invalido-no-objeto",
            },
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(parsed.amount).toBe(20);
        expect(parsed.source).toBeNull();
    });

    it("debe seguir soportando payloads legacy sin source ni destination", () => {
        const legacy = {
            type: "expense",
            amount: 30,
            institution_name: "Farmacia",
            is_credit_card: true,
        };

        const parsed = aiExtractionSchema.parse(legacy);
        expect(parsed.amount).toBe(30);
        expect(parsed.institution_name).toBe("Farmacia");
        expect(parsed.source).toBeNull();
        expect(parsed.destination).toBeNull();
    });

    it("debe preservar learning_trace con raw_extraction y applied_rule_ids", () => {
        const ruleId = "44444444-4444-4444-a444-444444444444";
        const rawExtraction = {
            merchant_name: "Supermaxi",
            amount: 45.5,
            category_name: "Alimentación",
        };
        const raw = {
            success: true,
            data: {
                type: "expense",
                amount: 45.5,
                merchant_name: "Supermaxi",
                learning_trace: {
                    raw_extraction: rawExtraction,
                    applied_rule_ids: [ruleId],
                },
            },
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(parsed.learning_trace).toEqual({
            raw_extraction: rawExtraction,
            applied_rule_ids: [ruleId],
        });
    });

    it("debe tolerar learning_trace malformado sin rechazar la extracción", () => {
        const raw = {
            type: "expense",
            amount: 12,
            learning_trace: {
                raw_extraction: "not-an-object",
                applied_rule_ids: ["not-a-uuid"],
            },
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(parsed.amount).toBe(12);
        expect(parsed.learning_trace).toEqual({
            raw_extraction: null,
            applied_rule_ids: [],
        });
    });

    it("debe coercionar applied_rule_ids null a []", () => {
        const raw = {
            type: "expense",
            amount: 12,
            learning_trace: {
                raw_extraction: null,
                applied_rule_ids: null,
            },
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(parsed.learning_trace).toEqual({
            raw_extraction: null,
            applied_rule_ids: [],
        });
    });

    it("debe degradar learning_trace no-objeto a null", () => {
        const raw = {
            type: "expense",
            amount: 12,
            learning_trace: "invalid-non-object",
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(parsed.amount).toBe(12);
        expect(parsed.learning_trace).toBeNull();
    });

    it("isEmptyExtraction devuelve true si el payload solo contiene learning_trace", () => {
        const raw = {
            learning_trace: {
                raw_extraction: { merchant_name: "X" },
                applied_rule_ids: [],
            },
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(isEmptyExtraction(parsed)).toBe(true);
    });
});

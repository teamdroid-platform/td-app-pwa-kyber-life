import type {
    AccountMappingResolutionPayload,
    FinancialLearningRule,
    LearningRuleStatus,
    MerchantAliasResolutionPayload,
} from "@/domain/entities/financial-learning";

export interface LearningRuleDisplay {
    typeLabel: string;
    statusLabel: string;
    statusTone: "active" | "pending" | "suppressed" | "disabled";
    rawLabel: string;
    resolvedTitle: string;
    tags: string[];
    searchableText: string;
}

const TX_TYPE_LABELS: Record<string, string> = {
    expense: "Gasto",
    income: "Ingreso",
    transfer: "Transferencia",
    payment: "Pago",
    refund: "Reembolso",
    withdrawal: "Retiro",
    deposit: "Depósito",
    fee: "Comisión",
    tax: "Impuesto",
    other: "Otro",
};

const STATUS_META: Record<
    LearningRuleStatus,
    { label: string; tone: LearningRuleDisplay["statusTone"] }
> = {
    ACTIVE: { label: "Activa", tone: "active" },
    PENDING_CONFIRMATION: { label: "Pendiente", tone: "pending" },
    SUPPRESSED: { label: "Suprimida", tone: "suppressed" },
    DISABLED: { label: "Desactivada", tone: "disabled" },
};

export function normalizeSearchText(value: string): string {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
}

function readString(obj: Record<string, unknown>, key: string): string | null {
    const val = obj[key];
    return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function appendLifecycleTags(tags: string[], rule: FinancialLearningRule): void {
    if (rule.status === "DISABLED" && rule.contradictionCount > 0) {
        const noun = rule.contradictionCount === 1 ? "contradicción" : "contradicciones";
        tags.push(`Desactivada por auto-freno (${rule.contradictionCount} ${noun})`);
    }
    if (rule.status === "SUPPRESSED") {
        tags.push("Bloqueada — no se volverá a aprender");
    }
}

export function formatLearningRule(rule: FinancialLearningRule): LearningRuleDisplay {
    const status = STATUS_META[rule.status];

    if (rule.ruleType === "MERCHANT_ALIAS") {
        const payload = rule.resolutionPayload as MerchantAliasResolutionPayload;
        const rawLabel = readString(rule.matchCriteria, "raw_sample") ?? rule.patternKey;
        const resolvedTitle = payload.canonical_merchant_name?.trim() || rule.patternKey;
        const tags: string[] = [];

        const categoryName = payload.default_category_name?.trim();
        if (categoryName) {
            tags.push(`Categoría: ${categoryName}`);
        }

        const forcedTxType = payload.forced_tx_type?.trim();
        if (forcedTxType) {
            const label = TX_TYPE_LABELS[forcedTxType.toLowerCase()] ?? forcedTxType;
            tags.push(`Tipo: ${label}`);
        }

        const defaultTitle = payload.default_title?.trim();
        if (defaultTitle) {
            tags.push(`Descripción fija: «${defaultTitle}»`);
        } else {
            const candidateTitle = readString(rule.matchCriteria, "candidate_title");
            const rawHits = rule.matchCriteria.title_hit_count;
            const hitCount = typeof rawHits === "number" ? rawHits : Number(rawHits ?? 0);
            if (
                candidateTitle &&
                Number.isFinite(hitCount) &&
                hitCount > 0 &&
                !rule.matchCriteria.title_varied
            ) {
                tags.push(`Candidata descripción: «${candidateTitle}» (${hitCount}/2)`);
            }
        }

        appendLifecycleTags(tags, rule);

        return {
            typeLabel: "Comercio",
            statusLabel: status.label,
            statusTone: status.tone,
            rawLabel,
            resolvedTitle,
            tags,
            searchableText: normalizeSearchText(
                `${rawLabel} ${resolvedTitle} ${rule.patternKey} ${tags.join(" ")}`,
            ),
        };
    }

    const payload = rule.resolutionPayload as AccountMappingResolutionPayload;
    const rawMask = readString(rule.matchCriteria, "raw_mask");
    const bankHint = readString(rule.matchCriteria, "bank_hint");
    const isMaskAlias = rule.patternKey.startsWith("acct_mask|");
    const isLevel2 = rule.patternKey.startsWith("acct_default|");

    const patternMask = rule.patternKey.match(/mask:([^|]+)/)?.[1] ?? "";
    const cleanedMask = (rawMask ?? patternMask)
        .replace(/^[•*\s]+/, "")
        .trim();

    const rawLabel = isMaskAlias
        ? (cleanedMask ? `Máscara •••• ${cleanedMask}` : rule.patternKey)
        : isLevel2
            ? `${bankHint || "Banco"} (por defecto)`
            : [bankHint, rawMask].filter(Boolean).join(" · ") || rule.patternKey;

    const normalizedCardType = payload.card_type?.toLowerCase();
    const kindLabel =
        payload.target_kind === "card"
            ? normalizedCardType === "credit"
                ? "Tarjeta Crédito"
                : normalizedCardType === "debit"
                    ? "Tarjeta Débito"
                    : "Tarjeta"
            : "Cuenta";

    const resolvedTitle =
        [
            kindLabel,
            payload.bank_name?.trim() || null,
            payload.last_four?.trim()
                ? `•••• ${payload.last_four.trim()}`
                : payload.canonical_account_display?.trim() || null,
        ]
            .filter(Boolean)
            .join(" ") ||
        payload.canonical_account_display?.trim() ||
        "Cuenta";

    const tags: string[] = [];
    if (isMaskAlias) {
        tags.push("Corrección de dígitos");
    } else if (isLevel2) {
        tags.push("Nivel 2 · Preferencia por defecto");
    } else {
        tags.push("Nivel 1 · Máscara exacta");
    }

    if (rule.status === "PENDING_CONFIRMATION") {
        tags.push(`${rule.confirmationCount} / 2 confirmaciones para activar`);
    }

    appendLifecycleTags(tags, rule);

    return {
        typeLabel: "Cuenta / Tarjeta",
        statusLabel: status.label,
        statusTone: status.tone,
        rawLabel,
        resolvedTitle,
        tags,
        searchableText: normalizeSearchText(
            `${rawLabel} ${resolvedTitle} ${rule.patternKey} ${tags.join(" ")}`,
        ),
    };
}
